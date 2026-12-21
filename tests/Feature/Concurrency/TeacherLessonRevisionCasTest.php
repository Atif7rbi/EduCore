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
use Tests\Support\CasPostgresFixture;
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
            try {
                CasPostgresFixture::assertSafe();
            } catch (\Throwable $exception) {
                parent::tearDown();

                throw $exception;
            }

            $this->resetDisposableFixture();

            return;
        }

        parent::tearDown();
    }

    public static function competingContent(): array
    {
        $content = [
            'ordered Arabic text' => [['blocks' => [['type' => 'text', 'value' => 'أولاً'], ['type' => 'text', 'value' => 'ثانياً']]]],
            'legacy' => [['blocks' => [['type' => 'paragraph', 'text' => 'فقرة قديمة']]]],
            'mixed' => [['blocks' => [['type' => 'text', 'value' => 'نص'], ['type' => 'paragraph', 'text' => 'قديم']]]],
            'unknown' => [['blocks' => [['type' => 'future', 'metadata' => ['keep' => ['أ', 'ب']]]]]],
        ];
        foreach ($content as $name => $case) {
            $content[$name.' with omitted second token'] = [...$case, 'omitted'];
        }
        $content['malformed second token'] = [...$content['ordered Arabic text'], 'malformed'];

        return $content;
    }

    #[DataProvider('competingContent')]
    public function test_waiting_writer_cannot_replace_first_commit(array $content, string $secondMode = 'guarded'): void
    {
        [$teacher, $lesson, $topic, $revision, $fields, $base, $opened] = $this->fixture();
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
                'omit_state' => $secondMode === 'omitted',
                ...($secondMode === 'malformed' ? ['supplied_state' => 'invalid'] : []),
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
            if ($secondMode === 'malformed') {
                // Present malformed input is rejected before acquiring the writer lock.
                $second = $b->finish();
            } else {
                $b->awaitBlockedByProcess($aReady['pid'], $bReady['pid']);
            }
            file_put_contents($commit, "GO\n", LOCK_EX);
            $first = $a->finish();
            $second ??= $b->finish();

            $this->assertSame(0, $first['_exit_code']);
            $this->assertSame(0, $second['_exit_code']);
            $this->assertSame($opened, $first['opened_state']);
            $this->assertSame($opened, $second['opened_state']);
            $this->assertSame(200, $first['status']);
            if ($secondMode === 'guarded') {
                $this->assertSame(409, $second['status']);
                $this->assertSame('lesson_revision_stale', $second['body']['error']['code']);
            } else {
                $this->assertSame(422, $second['status']);
                $this->assertSame('validation_failed', $second['body']['error']['code']);
                $this->assertArrayHasKey('expected_revision_state', $second['body']['error']['details']);
            }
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

    public function test_omitted_first_writer_rolls_back_before_guarded_writer_saves(): void
    {
        [, , , $revision, $fields, $base, $opened] = $this->fixture();
        $before = $revision->getRawOriginal();
        $first = PostgresProcessBarrier::start($base + [
            'fields' => array_replace($fields, ['content_payload' => ['body' => 'omitted']]),
            'omit_state' => true,
        ], 'teacher_lesson_revision_cas_worker.php');
        $second = PostgresProcessBarrier::start($base + [
            'fields' => array_replace($fields, ['content_payload' => ['body' => 'guarded']]),
        ], 'teacher_lesson_revision_cas_worker.php');
        try {
            $this->assertNotSame($first->awaitReady()['pid'], $second->awaitReady()['pid']);
            $first->release();
            $rejected = $first->finish();
            $this->assertSame(0, $rejected['_exit_code']);
            $this->assertSame(422, $rejected['status']);
            $this->assertSame($opened, $rejected['opened_state']);
            $this->assertSame($before, $revision->fresh()->getRawOriginal());
            $second->release();
            $saved = $second->finish();
            $this->assertSame(0, $saved['_exit_code']);
            $this->assertSame(200, $saved['status']);
            $this->assertSame($opened, $saved['opened_state']);
            $this->assertEquals(['body' => 'guarded'], $revision->fresh()->content_payload);
            $this->assertSame($saved['body']['data']['revision_state'], $revision->fresh()->revisionState());
        } finally {
            $first->cleanup();
            $second->cleanup();
        }
    }

    public static function lockedTransitions(): array
    {
        return [
            'disabled with valid token' => ['disable', false],
            'disabled with omitted token' => ['disable', true],
            'released with valid token' => ['release', false],
            'released with omitted token' => ['release', true],
        ];
    }

    #[DataProvider('lockedTransitions')]
    public function test_waiting_save_rechecks_authority_and_lifecycle(string $transition, bool $omit): void
    {
        [$teacher, , , $revision, $fields, $base, $opened] = $this->fixture();
        $worker = PostgresProcessBarrier::start($base + [
            'fields' => array_replace($fields, ['content_payload' => ['body' => 'must not write']]),
            'omit_state' => $omit,
        ], 'teacher_lesson_revision_cas_worker.php');
        try {
            $ready = $worker->awaitReady();
            DB::beginTransaction();
            $blockingPid = (int) DB::scalar('select pg_backend_pid()');
            if ($transition === 'disable') {
                DB::table('users')->where('id', $teacher->id)->update(['status' => 'disabled']);
            } else {
                DB::table('lesson_revisions')->where('id', $revision->id)->update(['released_at' => now()]);
            }
            $expected = $revision->fresh()->getRawOriginal();
            $worker->release();
            $worker->awaitBlockedByProcess($blockingPid, $ready['pid']);
            DB::commit();
            $rejected = $worker->finish();
            $this->assertSame(0, $rejected['_exit_code']);
            $this->assertSame($opened, $rejected['opened_state']);
            $this->assertSame($transition === 'disable' ? 404 : 409, $rejected['status']);
            if ($transition === 'release') {
                $this->assertSame('lesson_revision_released', $rejected['body']['error']['code']);
            }
            $this->assertArrayNotHasKey('data', $rejected['body']);
            $this->assertSame($expected, $revision->fresh()->getRawOriginal());
        } finally {
            if (DB::transactionLevel() > 0) {
                DB::rollBack();
            }
            $worker->cleanup();
        }
    }

    private function fixture(): array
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

        return [$teacher, $lesson, $topic, $revision, $fields, $base, $opened];
    }

    protected function setUp(): void
    {
        parent::setUp();

        // The inherited cleanup runs destructive migrations after a verified test.
        CasPostgresFixture::assertSafe();
        $this->verifiedFixture = true;
    }
}
