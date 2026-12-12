<?php

namespace Tests\Feature\Concurrency;

use App\Application\Curriculum\CreateOwnedCurriculum;
use App\Application\TeacherAssignment\AssignTeacherSubject;
use App\Models\CurriculumVersion;
use App\Models\Lesson;
use App\Models\LessonRevision;
use App\Models\Topic;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\CreatesOwnedCurriculumFixtures;
use Tests\Concerns\ResetsDedicatedTestDatabase;
use Tests\Support\PostgresProcessBarrier;
use Tests\TestCase;

class TeacherLessonRevisionCasTest extends TestCase
{
    use CreatesOwnedCurriculumFixtures;
    use ResetsDedicatedTestDatabase {
        tearDown as private resetDisposableFixture;
    }

    private bool $verifiedFixture = false;

    protected function tearDown(): void
    {
        if ($this->verifiedFixture) {
            $this->resetDisposableFixture();

            return;
        }

        parent::tearDown();
    }

    public static function competingContent(): array
    {
        return [
            'ordered Arabic text' => [['blocks' => [['type' => 'text', 'value' => 'أولاً'], ['type' => 'text', 'value' => 'ثانياً']]]],
            'legacy' => [['blocks' => [['type' => 'paragraph', 'text' => 'فقرة قديمة']]]],
            'mixed' => [['blocks' => [['type' => 'text', 'value' => 'نص'], ['type' => 'paragraph', 'text' => 'قديم']]]],
            'unknown' => [['blocks' => [['type' => 'future', 'metadata' => ['keep' => ['أ', 'ب']]]]]],
        ];
    }

    #[DataProvider('competingContent')]
    public function test_waiting_writer_cannot_replace_first_commit(array $content): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $teacher = User::factory()->create(['role' => 'teacher', 'status' => 'active']);
        $assignment = app(AssignTeacherSubject::class)->execute(
            actorUserId: $admin->id,
            teacherUserId: $teacher->id,
            subjectId: $this->canonicalSubjectId('mathematics'),
            operationId: (string) Str::uuid(),
            reason: 'CAS test fixture',
        );
        $curriculum = app(CreateOwnedCurriculum::class)->execute(
            actorUserId: $teacher->id,
            teacherSubjectAssignmentId: $assignment->id,
            name: 'CAS test fixture',
            educationStageId: null,
        );
        $version = CurriculumVersion::query()->create([
            'curriculum_id' => $curriculum->id, 'version_number' => 1, 'label' => 'CAS', 'status' => 'draft',
        ]);
        $topic = Topic::query()->create([
            'curriculum_version_id' => $version->id, 'name' => 'CAS topic', 'display_order' => 0,
        ]);
        $lesson = Lesson::query()->create([
            'curriculum_version_id' => $version->id, 'title' => 'CAS lesson', 'status' => 'draft', 'display_order' => 0,
        ]);
        $fields = [
            'revision_number' => 1, 'primary_topic_id' => $topic->id,
            'content_schema_version' => 1, 'content_payload' => ['blocks' => [['type' => 'text', 'value' => 'المسودة']]],
        ];
        $revision = LessonRevision::query()->create([
            ...$fields, 'lesson_id' => $lesson->id, 'curriculum_version_id' => $version->id,
        ]);
        $opened = $revision->refresh()->revisionState();
        $uri = "/api/teacher/subject-assignments/{$assignment->id}/curricula/{$curriculum->id}/versions/{$version->id}/lessons/{$lesson->id}/revisions";
        $base = ['uri' => $uri, 'revision_id' => $revision->id, 'teacher_id' => $teacher->id];
        $barrier = sys_get_temp_dir().'/educore-cas-'.Str::uuid();
        $written = $barrier.'-written';
        $commit = $barrier.'-commit';
        $a = $b = null;

        try {
            $a = PostgresProcessBarrier::start($base + [
                'fields' => array_replace($fields, ['content_payload' => $content]),
                'written_file' => $written, 'commit_file' => $commit,
            ], 'teacher_lesson_revision_cas_worker.php');
            $b = PostgresProcessBarrier::start($base + [
                'fields' => array_replace($fields, ['content_payload' => ['blocks' => [['type' => 'text', 'value' => 'متعارض']]]]),
            ], 'teacher_lesson_revision_cas_worker.php');
            $aReady = $a->awaitReady();
            $bReady = $b->awaitReady();
            $this->assertNotSame($aReady['pid'], $bReady['pid']);
            $a->release();
            $deadline = microtime(true) + 8;
            while (! is_file($written) && microtime(true) < $deadline) {
                usleep(10000);
            }
            $this->assertFileExists($written, 'Writer A must write while retaining its transaction locks.');
            $b->release();
            $b->awaitBlockedByProcess($aReady['pid'], $bReady['pid']);
            file_put_contents($commit, "GO\n", LOCK_EX);
            $first = $a->finish();
            $second = $b->finish();

            $this->assertSame(0, $first['_exit_code']);
            $this->assertSame(0, $second['_exit_code']);
            $this->assertSame($opened, $first['opened_state']);
            $this->assertSame($opened, $second['opened_state']);
            $this->assertSame(200, $first['status']);
            $this->assertSame(409, $second['status']);
            $this->assertSame('lesson_revision_stale', $second['body']['error']['code']);
            $this->assertArrayNotHasKey('data', $second['body']);

            $saved = $revision->fresh();
            $this->assertEquals($content, $saved->content_payload);
            $this->assertSame($first['body']['data']['revision_state'], $saved->revisionState());
            $this->assertNotSame($opened, $saved->revisionState());
            $this->assertSame(1, $saved->revision_number);
            $this->assertSame($topic->id, $saved->primary_topic_id);
            $this->assertSame(1, $saved->content_schema_version);
            $this->assertNull($saved->released_at);
            $this->assertNull($lesson->refresh()->published_revision_id);
        } finally {
            $a?->cleanup();
            $b?->cleanup();
            foreach ([$written, $commit] as $path) {
                if (is_file($path)) {
                    unlink($path);
                }
            }
        }
    }

    protected function setUp(): void
    {
        parent::setUp();

        // The inherited cleanup runs destructive migrations. Only use it on the private socket.
        $identity = DB::selectOne("select current_setting('cluster_name') as name,
            current_setting('server_version_num')::int / 10000 as major,
            inet_server_addr() is null as local_socket, current_database() as database_name, current_user as role");
        $this->assertSame('PX-STUDIO-S2-CAS-TEST', $identity->name);
        $this->assertSame(16, (int) $identity->major);
        $this->assertTrue($identity->local_socket);
        $this->assertSame('sewaellf_educore_test', $identity->database_name);
        $this->assertSame('sewaellf_educore_Admin', $identity->role);
        $this->verifiedFixture = true;
    }
}
