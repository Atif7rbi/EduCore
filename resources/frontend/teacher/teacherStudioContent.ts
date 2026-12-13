import { projectLessonContent } from '../lesson/lessonContent';
import type { TeacherLessonRevision } from './types';

const boundary = /^[\p{White_Space}\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{1d159}\u{1d173}-\u{1d17a}\u{e0020}]|[\p{White_Space}\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{1d159}\u{1d173}-\u{1d17a}\u{e0020}]$/u;

// The request middleware trims strings. Restrict writes to values that survive it
// and the browser's textarea transport without changes.
export function stableParagraph(value: string): boolean {
    // Unicode mode tests code points, so only unpaired surrogates match the surrogate range.
    const unstableControl = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202d\u202e\uD800-\uDFFF]/u;
    return value !== '' && !boundary.test(value) && !unstableControl.test(value)
        && /[^\p{White_Space}\p{Cf}]/u.test(value);
}

export function studioContent(revision: TeacherLessonRevision) {
    const reading = projectLessonContent(revision.content_schema_version, revision.content_payload);
    const paragraphs = reading.paragraphs.map(({ text }) => text);
    return {
        paragraphs,
        canonical: revision.content_payload_shape_preserved === true
            && reading.canonical && paragraphs.every(stableParagraph),
    };
}

export function studioState(revision: TeacherLessonRevision): string | null {
    const state = revision.revision_state;
    return typeof state === 'string' && state.length === 68 && /^lr1:[a-f0-9]{64}$/.test(state) ? state : null;
}

export function sameParagraphs(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function sameRevision(a: TeacherLessonRevision, b: TeacherLessonRevision): boolean {
    return a.id === b.id && a.lesson_id === b.lesson_id && a.curriculum_version_id === b.curriculum_version_id
        && a.revision_number === b.revision_number && a.primary_topic_id === b.primary_topic_id
        && a.content_schema_version === b.content_schema_version && a.released_at === b.released_at;
}
