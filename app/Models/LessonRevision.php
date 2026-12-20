<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use RuntimeException;

class LessonRevision extends Model
{
    use HasUuids;

    public const UPDATED_AT = null;

    protected $fillable = [
        'lesson_id',
        'curriculum_version_id',
        'revision_number',
        'primary_topic_id',
        'content_payload',
        'content_schema_version',
        'released_at',
    ];

    protected function casts(): array
    {
        return [
            'revision_number' => 'integer',
            'content_payload' => 'array',
            'content_schema_version' => 'integer',
            'released_at' => 'immutable_datetime',
        ];
    }

    public function revisionState(): string
    {
        $material = [
            'educore.teacher.lesson-revision.state.v1',
            strtolower($this->id),
            strtolower($this->lesson_id),
            strtolower($this->curriculum_version_id),
            $this->revision_number,
            strtolower($this->primary_topic_id),
            $this->content_schema_version,
            $this->released_at?->utc()->format('Y-m-d\TH:i:s.u\Z'),
            $this->created_at->copy()->utc()->format('Y-m-d\TH:i:s.u\Z'),
            $this->storedContentPayload(),
        ];

        return 'lr1:'.hash('sha256', json_encode($material, JSON_THROW_ON_ERROR));
    }

    public function contentPayloadShapePreserved(): bool
    {
        $stored = json_decode($this->storedContentPayload(), false, 512, JSON_THROW_ON_ERROR);

        return json_encode($stored, JSON_THROW_ON_ERROR)
            === json_encode($this->content_payload, JSON_THROW_ON_ERROR);
    }

    private function storedContentPayload(): string
    {
        $payload = $this->getRawOriginal('content_payload');

        if (! is_string($payload) || ! str_starts_with($payload, '{')) {
            throw new RuntimeException('Expected stored PostgreSQL lesson revision content.');
        }

        return $payload;
    }

    public function lesson(): BelongsTo
    {
        return $this->belongsTo(Lesson::class);
    }

    public function curriculumVersion(): BelongsTo
    {
        return $this->belongsTo(CurriculumVersion::class);
    }

    public function primaryTopic(): BelongsTo
    {
        return $this->belongsTo(
            Topic::class,
            'primary_topic_id'
        );
    }

    public function skills(): HasMany
    {
        return $this->hasMany(
            LessonRevisionSkill::class
        );
    }

    public function progresses(): HasMany
    {
        return $this->hasMany(
            LessonProgress::class
        );
    }
}
