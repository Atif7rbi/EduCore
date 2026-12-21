import {
    fireEvent,
    render,
    screen,
} from '@testing-library/react';
import {
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query';
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    TeacherAssessmentRevisionEditor,
} from './TeacherAssessmentRevisionEditor';
import {
    TeacherLessonRevisionEditor,
} from './TeacherLessonRevisionEditor';
import { EduCoreApiError } from '../api/errors';

interface RequestConfig {
    data?: unknown;
    method: string;
    url: string;
}

const apiRequestMock = vi.fn();

vi.mock('../api/client', () => ({
    apiRequest: (config: RequestConfig) => apiRequestMock(config),
}));

const context = {
    assignmentId: 'assignment-a',
    curriculumId: 'curriculum-a',
    curriculumVersionId: 'version-a',
    versionStatus: 'draft' as const,
};

function renderEditor(kind: 'lesson' | 'assessment') {
    const client = new QueryClient({
        defaultOptions: {
            mutations: { retry: false },
            queries: { retry: false },
        },
    });
    const props = {
        authenticatedUserId: 'teacher-a',
        context,
        onContextUnavailable: vi.fn(),
        onDirtyChange: vi.fn(),
        onLifecycleConflict: vi.fn().mockResolvedValue(undefined),
    };

    render(
        <QueryClientProvider client={client}>
            {kind === 'lesson' ? (
                <TeacherLessonRevisionEditor
                    {...props}
                    lesson={{
                        curriculum_version_id: 'version-a',
                        description: null,
                        display_order: 0,
                        id: 'lesson-a',
                        published_revision_id: null,
                        status: 'draft',
                        title: 'درس',
                    }}
                />
            ) : (
                <TeacherAssessmentRevisionEditor
                    {...props}
                    item={{
                        curriculum_version_id: 'version-a',
                        id: 'item-a',
                        internal_label: null,
                        item_type: 'multiple_choice',
                        published_revision_id: null,
                        status: 'draft',
                    }}
                />
            )}
        </QueryClientProvider>,
    );
}

describe('Teacher revision editors', () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
        apiRequestMock.mockResolvedValue([]);
    });

    it('does not submit invalid lesson JSON to the backend', async () => {
        renderEditor('lesson');
        fireEvent.click(await screen.findByRole('button', {
            name: 'إضافة نسخة درس',
        }));
        fireEvent.change(screen.getByLabelText('محتوى نسخة الدرس JSON'), {
            target: { value: '[]' },
        });
        fireEvent.click(screen.getByRole('button', {
            name: 'حفظ النسخة',
        }));

        expect(screen.getByText('أدخل كائن JSON صالحًا.')).toBeInTheDocument();
        expect(apiRequestMock.mock.calls.filter(
            ([request]) => request.method === 'POST',
        )).toHaveLength(0);
    });

    it('submits the opened state and preserves unsaved text on a stale conflict', async () => {
        const state = `lr1:${'a'.repeat(64)}`;
        const next = `lr1:${'b'.repeat(64)}`;
        const confirmed = `lr1:${'c'.repeat(64)}`;
        let changed = false;
        let saved = false;
        const requests: RequestConfig[] = [];
        apiRequestMock.mockImplementation(async (request: RequestConfig) => {
            if (request.method === 'PUT') {
                requests.push(request);
                if (changed) {
                    saved = true;
                    return { revision_state: confirmed };
                }
                changed = true;
                throw new EduCoreApiError({
                    status: 409, code: 'lesson_revision_stale', message: 'Conflict.', requestId: null,
                });
            }
            if (request.url.endsWith('/topics')) {
                return [{ id: 'topic-a', name: 'موضوع', curriculum_version_id: 'version-a' }];
            }
            if (request.url.endsWith('/revisions')) {
                return [{
                    id: 'revision-a', lesson_id: 'lesson-a', curriculum_version_id: 'version-a',
                    revision_number: 1, primary_topic_id: 'topic-a', content_schema_version: 1,
                    content_payload: { body: saved ? 'تعديل بعد المراجعة' : changed ? 'نص الخادم' : 'النص الأصلي' },
                    released_at: null, content_payload_shape_preserved: true, revision_state: saved ? confirmed : changed ? next : state,
                }];
            }
            return [];
        });
        renderEditor('lesson');
        fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }));
        const text = screen.getByLabelText('محتوى نسخة الدرس JSON');
        fireEvent.change(text, { target: { value: '{"body":"تعديلي"}' } });
        fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));
        await screen.findByText(/بقيت تعديلاتك هنا/);
        expect((await screen.findByLabelText<HTMLTextAreaElement>('النسخة الحالية على الخادم')).value).toContain('نص الخادم');
        expect(text).toHaveValue('{"body":"تعديلي"}');
        expect(screen.getByRole('button', { name: 'حفظ التعديل' })).toBeDisabled();
        expect(requests).toHaveLength(1);
        expect(requests[0].data).toMatchObject({
            expected_revision_state: state, content_payload: { body: 'تعديلي' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
        fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }));
        const reopened = screen.getByLabelText<HTMLTextAreaElement>('محتوى نسخة الدرس JSON');
        expect(reopened.value).toContain('نص الخادم');
        fireEvent.change(reopened, { target: { value: '{"body":"تعديل بعد المراجعة"}' } });
        fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));
        const editAgain = await screen.findByRole('button', { name: 'تعديل' });
        expect(requests).toHaveLength(2);
        expect(requests[1].data).toMatchObject({
            expected_revision_state: next, content_payload: { body: 'تعديل بعد المراجعة' },
        });
        fireEvent.click(editAgain);
        expect(screen.getByLabelText<HTMLTextAreaElement>('محتوى نسخة الدرس JSON').value).toContain('تعديل بعد المراجعة');
    });

    it('retains unsaved text on mandatory fingerprint validation failure without retrying', async () => {
        const state = `lr1:${'a'.repeat(64)}`;
        const requests: RequestConfig[] = [];
        apiRequestMock.mockImplementation(async (request: RequestConfig) => {
            if (request.method === 'PUT') {
                requests.push(request);
                throw new EduCoreApiError({
                    status: 422, code: 'validation_failed', message: 'The submitted data is invalid.', requestId: null,
                });
            }
            if (request.url.endsWith('/topics')) {
                return [{ id: 'topic-a', name: 'موضوع', curriculum_version_id: 'version-a' }];
            }
            if (request.url.endsWith('/revisions')) {
                return [{
                    id: 'revision-a', lesson_id: 'lesson-a', curriculum_version_id: 'version-a',
                    revision_number: 1, primary_topic_id: 'topic-a', content_schema_version: 1,
                    content_payload: { body: 'النص الأصلي' }, released_at: null,
                    content_payload_shape_preserved: true, revision_state: state,
                }];
            }
            return [];
        });
        renderEditor('lesson');
        fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }));
        const text = screen.getByLabelText('محتوى نسخة الدرس JSON');
        fireEvent.change(text, { target: { value: '{"body":"تعديل غير محفوظ"}' } });
        fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));
        expect(await screen.findByText('The submitted data is invalid.')).toBeVisible();
        expect(text).toHaveValue('{"body":"تعديل غير محفوظ"}');
        expect(requests).toHaveLength(1);
        expect(requests[0].data).toMatchObject({ expected_revision_state: state });
    });

    it('blocks a projected array when the stored JSON object shape would be lost', async () => {
        apiRequestMock.mockImplementation(async (request: RequestConfig) => request.url.endsWith('/revisions')
            ? [{
                id: 'revision-a', lesson_id: 'lesson-a', curriculum_version_id: 'version-a',
                revision_number: 1, primary_topic_id: 'topic-a', content_schema_version: 1,
                content_payload: { blocks: [{ type: 'text', value: 'نص' }] }, released_at: null,
                revision_state: `lr1:${'a'.repeat(64)}`, content_payload_shape_preserved: false,
            }]
            : []);
        renderEditor('lesson');
        expect(await screen.findByRole('button', { name: 'تعديل' })).toBeDisabled();
        expect(screen.queryByLabelText('محتوى نسخة الدرس JSON')).not.toBeInTheDocument();
    });

    it('does not submit invalid assessment JSON to the backend', async () => {
        renderEditor('assessment');
        fireEvent.click(await screen.findByRole('button', {
            name: 'إضافة نسخة',
        }));
        fireEvent.change(screen.getByLabelText('تصحيح نسخة التقييم'), {
            target: { value: 'not-json' },
        });
        fireEvent.click(screen.getByRole('button', {
            name: 'إنشاء النسخة',
        }));

        expect(screen.getByText('يجب أن تكون حقول JSON كائنات صالحة.')).toBeInTheDocument();
        expect(apiRequestMock.mock.calls.filter(
            ([request]) => request.method === 'POST',
        )).toHaveLength(0);
    });

    it('renders released assessment revisions as read-only history', async () => {
        apiRequestMock.mockImplementation((config: RequestConfig) => {
            if (config.url.endsWith('/revisions')) {
                return Promise.resolve([
                    {
                        assessment_item_id: 'item-a',
                        content_payload: {},
                        content_schema_version: 1,
                        curriculum_version_id: 'version-a',
                        difficulty: 'medium',
                        id: 'revision-a',
                        primary_topic_id: null,
                        released_at: '2026-01-01T00:00:00Z',
                        revision_number: 1,
                        scoring_payload: {},
                        scoring_schema_version: 1,
                    },
                ]);
            }

            return Promise.resolve([]);
        });

        renderEditor('assessment');

        expect(await screen.findByText(/مُصدرة/)).toBeInTheDocument();
        expect(screen.queryByRole('button', {
            name: 'إصدار',
        })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', {
            name: 'تعديل',
        })).not.toBeInTheDocument();
    });
});
