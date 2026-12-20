import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EduCoreApiError } from '../api/errors';
import { fetchTeacherCurriculumVersions, fetchTeacherLessonRevisions, updateTeacherLessonRevision } from './api';
import { TeacherStudio } from './TeacherStudio';
import type { TeacherLessonRevision } from './types';

vi.mock('./api', async (importOriginal) => ({
    ...await importOriginal<typeof import('./api')>(),
    fetchTeacherCurriculumVersions: vi.fn(),
    fetchTeacherLessonRevisions: vi.fn(),
    updateTeacherLessonRevision: vi.fn(),
}));

const reads = vi.mocked(fetchTeacherLessonRevisions);
const writes = vi.mocked(updateTeacherLessonRevision);
const versions = vi.mocked(fetchTeacherCurriculumVersions);
const fingerprint = (value: string) => `lr1:${value.repeat(64)}`;
const revision: TeacherLessonRevision = {
    id: 'revision-a', lesson_id: 'lesson-a', curriculum_version_id: 'version-a',
    revision_number: 1, primary_topic_id: 'topic-a', released_at: null,
    revision_state: fingerprint('a'), content_schema_version: 1, content_payload_shape_preserved: true,
    content_payload: { blocks: [
        { type: 'text', value: 'نصف الشكل يساوي ربعين من الشكل نفسه.' },
        { type: 'text', value: 'تتغير طريقة التقسيم، وتبقى الكمية نفسها.' },
    ] },
};

beforeEach(() => {
    vi.resetAllMocks();
    reads.mockResolvedValue([revision]);
    versions.mockResolvedValue([{ id: 'version-a', curriculum_id: 'curriculum-a', status: 'draft', label: 'مسودة', version_number: 1 }]);
});

function renderStudio() {
    const onClose = vi.fn();
    const onDirtyChange = vi.fn();
    const onContextUnavailable = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
        <QueryClientProvider client={client}>
        <TeacherStudio
            authenticatedUserId="teacher-a"
            context={{ assignmentId: 'assignment-a', curriculumId: 'curriculum-a', curriculumVersionId: 'version-a', versionStatus: 'draft' }}
            lessons={[{
                id: 'lesson-a', curriculum_version_id: 'version-a', title: 'الكسور',
                description: null, display_order: 1, status: 'draft', published_revision_id: null,
            }]}
            subjectLabel="الرياضيات"
            curriculumLabel="رياضيات الصف السابع"
            versionLabel="الإصدار الأول"
            onClose={onClose}
            onDirtyChange={onDirtyChange}
            onContextUnavailable={onContextUnavailable}
            onLifecycleConflict={vi.fn().mockResolvedValue(undefined)}
        />
        </QueryClientProvider>,
    );
    return { container, onClose, onDirtyChange, onContextUnavailable, user: userEvent.setup() };
}

async function open(user: ReturnType<typeof userEvent.setup>) {
    await user.selectOptions(screen.getByLabelText('الدرس'), 'lesson-a');
    const option = await screen.findByRole('option', { name: /مسودة|صادرة/ });
    await user.selectOptions(screen.getByLabelText('نسخة الدرس'), option);
    await user.click(screen.getByRole('button', { name: 'فتح النسخة' }));
}

describe('Teacher Studio presentation', () => {
    it('starts in RTL authoring with real context labels and no publishing controls', async () => {
        const { onClose, user } = renderStudio();
        expect(screen.getByRole('heading', { name: 'استوديو المعلّم' })).toHaveFocus();
        expect(screen.getByRole('region', { name: 'استوديو المعلّم' })).toHaveAttribute('dir', 'rtl');
        expect(screen.getByText('رياضيات الصف السابع')).toBeVisible();
        expect(screen.getByRole('article', { name: 'مساحة التأليف' })).toBeVisible();
        expect(screen.queryByRole('button', { name: /نشر|إصدار|حفظ/ })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'العودة إلى الدروس' }));
        expect(onClose).toHaveBeenCalledOnce();
    });

    it('removes secondary panels in focus mode and restores authoring', async () => {
        const { user } = renderStudio();
        await user.click(screen.getByRole('button', { name: 'وضع التركيز' }));
        expect(screen.queryByRole('region', { name: 'هيكل الدرس' })).not.toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'مكتبة المكوّنات' })).not.toBeInTheDocument();
        expect(screen.getByRole('article', { name: 'مساحة التأليف' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'التأليف' }));
        expect(screen.getByRole('region', { name: 'هيكل الدرس' })).toBeInTheDocument();
        const library = screen.getByRole('region', { name: 'مكتبة المكوّنات' });
        expect(within(library).getAllByRole('listitem')).toHaveLength(6);
        expect(within(library).queryByRole('button')).not.toBeInTheDocument();
    });

    it('provides a mobile disclosure with keyboard dismissal and focus return', () => {
        const { container } = renderStudio();
        const trigger = within(container).getAllByRole('button', { name: 'هيكل الدرس' })
            .find((button) => button.classList.contains('teacher-studio__mobile-toggle'));
        expect(trigger).toBeDefined();
        fireEvent.click(trigger!);
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
        const outline = screen.getByRole('region', { name: 'هيكل الدرس' });
        fireEvent.keyDown(outline, { key: 'Escape' });
        expect(trigger).toHaveAttribute('aria-expanded', 'false');
        expect(trigger).toHaveFocus();
    });

    it('previews the locally reordered canonical paragraphs in a selectable frame', async () => {
        const { user } = renderStudio();
        await open(user);
        await user.click(screen.getAllByRole('button', { name: /نقل الفقرة .* لأسفل/ })[0]);
        await user.click(screen.getByRole('button', { name: 'معاينة الطالب' }));
        expect(screen.getByText('معاينة محلية للمسودة · عرض خاص بالمعلّم')).toBeVisible();
        expect(screen.queryByRole('article', { name: 'مساحة التأليف' })).not.toBeInTheDocument();
        const reading = screen.getByRole('article', { name: 'محتوى الدرس' });
        const frame = reading.closest('.teacher-studio__reading');
        expect(reading.querySelector('p')).toHaveTextContent('تتغير طريقة التقسيم');
        expect(reading).toHaveAttribute('dir', 'rtl');
        expect(within(reading).queryByRole('button')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'الجوال' }));
        expect(frame).toHaveAttribute('data-device', 'mobile');
        await user.click(screen.getByRole('button', { name: 'سطح المكتب' }));
        expect(frame).toHaveAttribute('data-device', 'desktop');
    });

    it('labels a released preview as teacher-only without describing it as a draft', async () => {
        reads.mockResolvedValue([{ ...revision, released_at: '2026-12-12T00:00:00Z' }]);
        const { user } = renderStudio();
        await open(user);
        await user.click(screen.getByRole('button', { name: 'معاينة الطالب' }));
        expect(screen.getByText('معاينة محلية للنسخة الصادرة · عرض خاص بالمعلّم')).toBeVisible();
        expect(screen.queryByText('معاينة محلية للمسودة · عرض خاص بالمعلّم')).not.toBeInTheDocument();
        expect(writes).not.toHaveBeenCalled();
    });

    it('adds, removes and saves ordered paragraphs using the opened fingerprint and fresh readback', async () => {
        const { user } = renderStudio();
        await open(user);
        await user.click(screen.getByRole('button', { name: 'إضافة فقرة' }));
        const unicode = '🌱 ربيع\nصيف 👩🏽‍🔬 𐐷';
        fireEvent.change(screen.getAllByRole('textbox', { name: /نص الفقرة/ })[2], { target: { value: unicode } });
        await user.click(screen.getAllByRole('button', { name: /حذف الفقرة/ })[0]);
        await user.click(screen.getAllByRole('button', { name: /نقل الفقرة .* لأعلى/ })[1]);
        const updated = { ...revision, revision_state: fingerprint('b'), content_payload: { blocks: [
            { type: 'text', value: unicode },
            { type: 'text', value: 'تتغير طريقة التقسيم، وتبقى الكمية نفسها.' },
        ] } };
        const saveStatus = screen.getByText('تعديلات غير محفوظة');
        expect(saveStatus).toHaveAttribute('aria-live', 'polite');
        expect(saveStatus).toHaveAttribute('aria-atomic', 'true');
        expect(saveStatus.closest('[role="status"]')).toHaveAttribute('aria-live', 'off');
        writes.mockImplementationOnce(async () => {
            reads.mockResolvedValue([updated]);
            return updated;
        });
        await user.click(screen.getByRole('button', { name: 'حفظ المسودة' }));
        const success = await screen.findByText('تم حفظ المسودة والتحقق منها.');
        expect(success).toBeVisible();
        expect(success).toBe(saveStatus);
        expect(writes).toHaveBeenCalledExactlyOnceWith('assignment-a', 'curriculum-a', 'version-a', 'lesson-a', 'revision-a', {
            expected_revision_state: fingerprint('a'), revision_number: 1, primary_topic_id: 'topic-a',
            content_schema_version: 1, content_payload: updated.content_payload,
        });
        expect(reads).toHaveBeenCalledTimes(4);
        await user.click(screen.getByRole('button', { name: 'فتح النسخة' }));
        expect(screen.getAllByRole('textbox', { name: /نص الفقرة/ })[0]).toHaveValue(unicode);
        expect(screen.getByRole('button', { name: 'حفظ المسودة' })).toBeDisabled();
    });

    it('previews supported mixed text with the shared fallback and no write', async () => {
        const payload = { blocks: [
            { type: 'paragraph', text: 'فقرة قديمة\n🌱' },
            { type: 'widget', text: 'محتوى مخفي' },
            { type: 'text', value: 'فقرة حديثة 𐐷', metadata: ['keep'] },
        ] };
        const raw = JSON.stringify(payload);
        reads.mockResolvedValue([{ ...revision, content_payload: payload }]);
        const { user } = renderStudio();
        await open(user);
        await user.click(screen.getByRole('button', { name: 'معاينة الطالب' }));
        const article = screen.getByRole('article', { name: 'محتوى الدرس' });
        expect([...article.querySelectorAll('.lesson-article__paragraph')].map((item) => item.textContent))
            .toEqual(['فقرة قديمة\n🌱', 'فقرة حديثة 𐐷']);
        expect(within(article).getByText(/بعض محتوى هذا الدرس/)).toBeVisible();
        expect(within(article).queryByText('محتوى مخفي')).not.toBeInTheDocument();
        expect(writes).not.toHaveBeenCalled();
        expect(JSON.stringify(payload)).toBe(raw);
    });

    it.each([409, 422, 500])('preserves the draft after HTTP %s with no automatic retry', async (status) => {
        const { user, onDirtyChange } = renderStudio();
        await open(user);
        const input = screen.getAllByRole('textbox', { name: /نص الفقرة/ })[0];
        fireEvent.change(input, { target: { value: 'نص غير محفوظ' } });
        const saveStatus = screen.getByText('تعديلات غير محفوظة');
        writes.mockRejectedValueOnce(new EduCoreApiError({ status, code: 'conflict', message: 'test', requestId: null }));
        const save = screen.getByRole('button', { name: 'حفظ المسودة' });
        await user.click(save);
        const message = await screen.findByText(/بقيت تعديلاتك/);
        expect(message).toBeVisible();
        if (status === 409) expect(message).toBe(saveStatus);
        expect(input).toHaveValue('نص غير محفوظ');
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);
        expect(writes).toHaveBeenCalledTimes(1);
        if (status === 422) expect(save).toBeEnabled();
        else expect(save).toBeDisabled();
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
        try {
            await user.click(screen.getByRole('button', { name: 'العودة إلى الدروس' }));
            expect(confirm).toHaveBeenCalledOnce();
            expect(input).toHaveValue('نص غير محفوظ');
        } finally {
            confirm.mockRestore();
        }
    });

    it('does not write if a fresh read shows that the opened fingerprint is stale', async () => {
        const { user } = renderStudio();
        await open(user);
        fireEvent.change(screen.getAllByRole('textbox', { name: /نص الفقرة/ })[0], { target: { value: 'تعديل محلي' } });
        reads.mockResolvedValue([{ ...revision, revision_state: fingerprint('b') }]);
        await user.click(screen.getByRole('button', { name: 'حفظ المسودة' }));
        expect(await screen.findByText(/تغيّرت المسودة على الخادم/)).toBeVisible();
        expect(writes).not.toHaveBeenCalled();
    });

    it('keeps an unconfirmed readback dirty and reconciles it without replaying PUT', async () => {
        const { user, onDirtyChange } = renderStudio();
        await open(user);
        fireEvent.change(screen.getAllByRole('textbox', { name: /نص الفقرة/ })[0], { target: { value: 'تعديل على الخادم' } });
        const saved = { ...revision, revision_state: fingerprint('b'), content_payload: { blocks: [
            { type: 'text', value: 'تعديل على الخادم' },
            { type: 'text', value: 'تتغير طريقة التقسيم، وتبقى الكمية نفسها.' },
        ] } };
        writes.mockImplementationOnce(async () => {
            reads.mockRejectedValueOnce(new Error('readback failed'));
            return saved;
        });
        await user.click(screen.getByRole('button', { name: 'حفظ المسودة' }));
        expect(await screen.findByText(/تعذّر تأكيد نتيجة الحفظ/)).toBeVisible();
        expect(onDirtyChange).toHaveBeenLastCalledWith(true);
        reads.mockResolvedValue([saved]);
        await user.click(screen.getByRole('button', { name: 'التحقق من النسخة على الخادم' }));
        await screen.findByText('تم حفظ المسودة والتحقق منها.');
        expect(writes).toHaveBeenCalledTimes(1);
    });

    it.each<Partial<TeacherLessonRevision>>([
        { released_at: '2026-12-12T00:00:00Z' },
        { content_payload_shape_preserved: false },
        { revision_state: undefined },
        { content_schema_version: 2 },
        { content_payload: { blocks: [{ type: 'paragraph', text: 'فقرة قديمة' }] } },
        { content_payload: { blocks: [{ type: 'paragraph', text: 'فقرة قديمة' }, { type: 'text', value: 'فقرة جديدة' }] } },
        { content_payload: { blocks: [{ type: 'future', value: 'محتوى غير معروف' }] } },
        { content_payload: { blocks: [{ type: 'text', value: '\u061cنص' }] } },
    ])('protects released, unsupported or lossy content %j', async (overrides) => {
        reads.mockResolvedValue([{ ...revision, ...overrides }]);
        const { user } = renderStudio();
        await open(user);
        expect(await screen.findByText(/للقراءة فقط|لا تدعم التحرير الآمن/)).toBeVisible();
        expect(screen.queryByRole('textbox', { name: /نص الفقرة/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'حفظ المسودة' })).not.toBeInTheDocument();
        if (overrides.content_payload?.blocks?.toString() && 'content_payload' in overrides
            && JSON.stringify(overrides).includes('فقرة قديمة')) {
            expect(within(screen.getByRole('article', { name: 'مساحة التأليف' })).getByText('فقرة قديمة')).toBeVisible();
        }
        expect(writes).not.toHaveBeenCalled();
    });

    it('routes an authorization loss through the existing guarded context path', async () => {
        reads.mockRejectedValue(new EduCoreApiError({ status: 403, code: 'forbidden', message: 'test', requestId: null }));
        const { user, onContextUnavailable } = renderStudio();
        await user.selectOptions(screen.getByLabelText('الدرس'), 'lesson-a');
        await waitFor(() => expect(onContextUnavailable).toHaveBeenCalled());
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(writes).not.toHaveBeenCalled();
    });
});
