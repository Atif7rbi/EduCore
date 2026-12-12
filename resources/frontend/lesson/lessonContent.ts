type LessonReadingStatus = 'complete' | 'partial' | 'unsupported-content' | 'unsupported-version';

interface LessonParagraph {
    position: number;
    text: string;
}

interface LessonReading {
    paragraphs: LessonParagraph[];
    status: LessonReadingStatus;
    canonical: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function projectLessonContent(version: unknown, payload: unknown): LessonReading {
    const paragraphs: LessonParagraph[] = [];
    if (version !== 1) {
        return { paragraphs, status: 'unsupported-version', canonical: false };
    }
    if (!isObject(payload) || !Object.hasOwn(payload, 'blocks') || !Array.isArray(payload.blocks)) {
        return { paragraphs, status: 'unsupported-content', canonical: false };
    }

    let partial = Object.keys(payload).length !== 1;
    let canonical = !partial;
    for (const [position, block] of payload.blocks.entries()) {
        if (!isObject(block) || !Object.hasOwn(block, 'type')) {
            partial = true;
            continue;
        }

        const exact = Object.keys(block).length === 2;
        const isText = block.type === 'text' && Object.hasOwn(block, 'value');
        const isLegacy = block.type === 'paragraph' && exact && Object.hasOwn(block, 'text');
        const text = isText ? block.value : isLegacy ? block.text : null;
        if (typeof text !== 'string' || !/[^\p{White_Space}\p{Cf}]/u.test(text)) {
            partial = true;
            continue;
        }

        paragraphs.push({ position, text });
        partial ||= !exact;
        canonical &&= isText;
    }

    if (paragraphs.length === 0) {
        return { paragraphs, status: 'unsupported-content', canonical: false };
    }
    return { paragraphs, status: partial ? 'partial' : 'complete', canonical: canonical && !partial };
}
