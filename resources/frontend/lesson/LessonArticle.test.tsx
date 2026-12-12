import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { stableParagraph } from '../teacher/teacherStudioContent';
import { LessonArticle } from './LessonArticle';
import { projectLessonContent } from './lessonContent';

describe('Lesson content presentation', () => {
    it('preserves ordered Arabic, Unicode and line breaks and treats markup as text', () => {
        const text = ['🌱 عربي\n𐐷 و 👩🏽‍🔬', '<img src="https://example.test/external">'];
        const payload = { blocks: text.map((value) => ({ type: 'text', value })) };
        render(<LessonArticle version={1} payload={payload} />);
        const article = screen.getByRole('article', { name: 'محتوى الدرس' });
        expect(article).toHaveAttribute('dir', 'rtl');
        expect(article).toHaveAttribute('lang', 'ar');
        expect([...article.querySelectorAll('bdi')].map((item) => item.textContent)).toEqual(text);
        expect(article.querySelector('a, img, iframe, script')).toBeNull();
        expect(projectLessonContent(1, payload)).toMatchObject({ status: 'complete', canonical: true });
    });

    it('preserves readable positions and marks omissions and extra keys without rewriting the payload', () => {
        const payload = Object.freeze({
            blocks: Object.freeze([
                Object.freeze({ type: 'paragraph', text: 'فقرة قديمة' }),
                Object.freeze({ type: 'embed', value: 'محتوى غير مدعوم' }),
                Object.freeze({ type: 'text', value: 'فقرة حديثة', metadata: true }),
                Object.freeze({ type: 'paragraph', text: 'صيغة قديمة غير دقيقة', added: true }),
                Object.freeze({ type: 'text', value: ' \u200b ' }),
            ]),
        });
        expect(projectLessonContent(1, payload)).toEqual({
            paragraphs: [{ position: 0, text: 'فقرة قديمة' }, { position: 2, text: 'فقرة حديثة' }],
            status: 'partial', canonical: false,
        });
        render(<LessonArticle version={1} payload={payload} />);
        const article = screen.getByRole('article');
        expect(within(article).getByText(/بعض محتوى هذا الدرس/)).toBeInTheDocument();
        expect(within(article).queryByText('محتوى غير مدعوم')).not.toBeInTheDocument();
    });

    it('reads exact legacy and supported mixed blocks without classifying them as canonical authorship', () => {
        const legacy = { type: 'paragraph', text: 'فقرة قديمة' };
        const text = { type: 'text', value: 'فقرة حديثة' };
        expect(projectLessonContent(1, { blocks: [legacy, text] })).toEqual({
            paragraphs: [{ position: 0, text: legacy.text }, { position: 1, text: text.value }],
            status: 'complete', canonical: false,
        });
    });

    it.each([null, undefined, '1', 2])('does not infer content from unsupported schema %s', (version) => {
        const payload = { blocks: [{ type: 'text', value: 'محتوى غير مدعوم' }] };
        render(<LessonArticle version={version} payload={payload} />);
        expect(screen.getByText(/إصدار محتوى هذا الدرس غير مدعوم/)).toBeInTheDocument();
        expect(screen.queryByText('محتوى غير مدعوم')).not.toBeInTheDocument();
    });

    it('uses the unsupported-content fallback when no readable paragraph survives', () => {
        render(<LessonArticle version={1} payload={{ blocks: { 0: { type: 'text', value: 'غير متاح' } } }} />);
        expect(screen.getByText(/تنسيقًا لم يتم عرضه بعد/)).toBeInTheDocument();
    });
});

describe('Teacher paragraph transport', () => {
    it.each(['😀', '𐐷', '👩🏽‍🔬', '🌱 العربية\nنصٌّ\tصحيح', 'س\u200dلام'])('allows valid Unicode %s', (value) => {
        expect(stableParagraph(value)).toBe(true);
    });

    it.each(['\ud800', '\udc00', 'أ\u0000ب', 'أ\u001bb', 'أ\rb', 'أ\u202eb', '\u061cنص', 'نص\u00a0', '  '])('rejects unsafe input %j', (value) => {
        expect(stableParagraph(value)).toBe(false);
    });
});
