import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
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
    EduCoreApiError,
} from '../../api/errors';
import {
    LessonsPanel,
} from './LessonsPanel';

import type {
    CurriculumVersion,
} from './types';

interface RequestConfig {
    method: string;
    url: string;
    data?: unknown;
}

const apiRequestMock = vi.fn();

vi.mock('../../api/client', () => ({
    apiRequest: (config: RequestConfig) => apiRequestMock(config),
}));

vi.mock('./LessonRevisionsPanel', () => ({
    LessonRevisionsPanel: ({ lesson }: {
        lesson: { title: string; status: string };
    }) => (
        <div data-testid="lesson-authoring">
            {lesson.title} · {lesson.status}
        </div>
    ),
}));

const draftVersion: CurriculumVersion = {
    id: 'version-1',
    curriculum_id: 'curriculum-1',
    version_number: 1,
    label: 'الإصدار الأول',
    status: 'draft',
};

function lesson(status: 'draft' | 'published' = 'draft') {
    return {
        id: 'lesson-1',
        curriculum_version_id: 'version-1',
        title: 'النسب والتناسب',
        description: 'مقدمة في النسب.',
        status,
        display_order: 1,
        published_revision_id:
            status === 'published' ? 'revision-1' : null,
        created_at: null,
        updated_at: null,
    };
}

function renderPanel(version: CurriculumVersion = draftVersion) {
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
        },
    });

    return render(
        <QueryClientProvider client={client}>
            <LessonsPanel version={version} />
        </QueryClientProvider>,
    );
}

describe('LessonsPanel', () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    it('uses the lesson title as the single entry point to details', async () => {
        apiRequestMock.mockResolvedValue([lesson()]);
        renderPanel();

        expect(await screen.findByText('النسب والتناسب')).toBeInTheDocument();
        expect(screen.getByRole('button', {
            name: 'فتح الدرس النسب والتناسب',
        })).toBeInTheDocument();
        expect(screen.queryByRole('button', {
            name: 'إدارة الدرس',
        })).not.toBeInTheDocument();
        expect(screen.queryByText('إجراءات')).not.toBeInTheDocument();
        expect(screen.getByText('ترتيب الدروس')).toBeInTheDocument();
        expect(screen.queryByText('ترتيب الظهور')).not.toBeInTheDocument();
    });

    it('names the native table once and keeps the four scoped headers', async () => {
        apiRequestMock.mockResolvedValue([lesson()]);
        renderPanel();

        const table = await screen.findByRole('table', { name: 'ترتيب الدروس' });
        expect(table.querySelectorAll('caption')).toHaveLength(1);
        expect(table.querySelector('caption')).toHaveTextContent('ترتيب الدروس');
        expect(table.querySelectorAll('th[scope="col"]')).toHaveLength(4);
        expect(table.parentElement).toHaveAttribute('tabindex', '-1');
        expect(screen.queryByRole('region', { name: 'منطقة تمرير جدول الدروس' })).not.toBeInTheDocument();
    });

    it.each([
        { filters: 'search only', term: 'لا توجد مادة كهذه', status: 'all' },
        { filters: 'status only', term: '', status: 'unpublished' },
        { filters: 'search and status together', term: '\u00a0 النسب sTeM \u00a0', status: 'published' },
    ])('resets $filters, restoring the sorted rows and search focus', async ({ term, status }) => {
        apiRequestMock.mockResolvedValue([
            { ...lesson('published'), id: 'lesson-2', title: 'الجبر', display_order: 2 },
            { ...lesson(), title: 'النسب STEM' },
        ]);
        renderPanel();
        await screen.findByRole('table', { name: 'ترتيب الدروس' });

        const search = screen.getByRole('searchbox', { name: 'البحث في الدروس' });
        const filter = screen.getByRole('combobox', { name: 'تصفية حالة الدروس' });
        fireEvent.change(search, { target: { value: term } });
        if (term.includes('sTeM')) {
            expect(screen.getByRole('button', { name: 'فتح الدرس النسب STEM' })).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'فتح الدرس الجبر' })).not.toBeInTheDocument();
        }
        fireEvent.change(filter, { target: { value: status } });
        const reset = screen.getByRole('button', { name: 'مسح البحث والتصفية' });
        expect(screen.getByText('لا توجد نتائج مطابقة للبحث أو التصفية.')).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();

        reset.focus();
        fireEvent.click(reset);

        expect(search).toHaveValue('');
        expect(filter).toHaveValue('all');
        expect(search).toHaveFocus();
        expect(reset).not.toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: /^فتح الدرس/ })
            .map((button) => button.getAttribute('aria-label')))
            .toEqual(['فتح الدرس النسب STEM', 'فتح الدرس الجبر']);
        expect(apiRequestMock).toHaveBeenCalledExactlyOnceWith({
            method: 'GET',
            url: '/api/admin/curriculum-versions/version-1/lessons',
            // The scoped read has no filter arguments.
        });
    });

    it.each(['draft', 'published'] as const)(
        'keeps the inspector and permissions for a selected lesson in a %s version',
        async (status) => {
            apiRequestMock.mockResolvedValue([lesson('published')]);
            renderPanel({ ...draftVersion, status });
            const rowName = { name: 'فتح الدرس النسب والتناسب' };
            fireEvent.click(await screen.findByRole('button', rowName));
            const inspector = screen.getByTestId('lesson-authoring');
            const editName = { name: 'تعديل بيانات الدرس' };

            fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'الجبر' } });
            expect(screen.queryByRole('button', rowName)).not.toBeInTheDocument();
            expect(screen.getByTestId('lesson-authoring')).toBe(inspector);
            fireEvent.click(screen.getByRole('button', { name: 'مسح البحث والتصفية' }));

            expect(screen.getByTestId('lesson-authoring')).toBe(inspector);
            expect(screen.getByRole('button', rowName).closest('tr'))
                .toHaveClass('admin-lessons-table__row--selected');
            if (status === 'draft') {
                expect(screen.getByRole('button', editName)).toBeEnabled();
            } else {
                expect(screen.queryByRole('button', editName)).not.toBeInTheDocument();
            }
            expect(apiRequestMock).toHaveBeenCalledTimes(1);
        },
    );

    it('keeps loading and a genuinely empty catalog distinct from filtered results', async () => {
        apiRequestMock.mockResolvedValue([]);
        renderPanel();
        const reset = { name: 'مسح البحث والتصفية' };
        expect(screen.getByText('جار تحميل الدروس…')).toBeInTheDocument();
        expect(screen.queryByRole('button', reset)).not.toBeInTheDocument();
        await screen.findByText('لا توجد دروس حتى الآن.');
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'الجبر' } });
        expect(screen.getByText('لا توجد دروس حتى الآن.')).toBeInTheDocument();
        expect(screen.queryByRole('button', reset)).not.toBeInTheDocument();
    });

    it.each([500, 403])('keeps a failed read (%i) distinct from filtered results', async (status) => {
        apiRequestMock.mockRejectedValue(new EduCoreApiError({
            status,
            code: status === 403 ? 'forbidden' : 'server_error',
            message: 'تعذر إكمال الطلب.',
            requestId: null,
        }));
        renderPanel();

        await screen.findByText('تعذر تحميل الدروس.');
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'الجبر' } });
        expect(screen.getByText('تعذر تحميل الدروس.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'مسح البحث والتصفية' })).not.toBeInTheDocument();
    });

    it('adds the scroll stop only during overflow and keeps focus and selection on resize', async () => {
        let measure: (() => void) | undefined;
        const disconnect = vi.fn();
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) { measure = callback; }
            observe() {}
            disconnect = disconnect;
        });
        try {
            apiRequestMock.mockResolvedValue([lesson()]);
            const { unmount } = renderPanel();
            const table = await screen.findByRole('table', { name: 'ترتيب الدروس' });
            const wrapper = table.parentElement!;
            const clientWidth = vi.spyOn(wrapper, 'clientWidth', 'get').mockReturnValue(280);
            vi.spyOn(wrapper, 'scrollWidth', 'get').mockReturnValue(500);
            const rowAction = screen.getByRole('button', { name: 'فتح الدرس النسب والتناسب' });
            fireEvent.click(rowAction);
            expect(screen.getByTestId('lesson-authoring')).toBeInTheDocument();

            act(() => measure!());
            const region = screen.getByRole('region', { name: 'منطقة تمرير جدول الدروس' });
            expect(region).toBe(wrapper);
            expect(region).toHaveAttribute('tabindex', '0');
            expect(region).toHaveAccessibleDescription('مرّر الجدول أفقيًا لعرض بقية الأعمدة.');
            region.focus();
            clientWidth.mockReturnValue(500);
            act(() => measure!());
            expect(wrapper).toHaveAttribute('tabindex', '-1');
            expect(wrapper).toHaveFocus();
            expect(screen.getByTestId('lesson-authoring')).toBeInTheDocument();

            rowAction.focus();
            clientWidth.mockReturnValue(280);
            act(() => measure!());
            expect(region).toHaveAttribute('tabindex', '0');
            expect(rowAction).toHaveFocus();
            expect(screen.getByTestId('lesson-authoring')).toBeInTheDocument();
            unmount();
            expect(disconnect).toHaveBeenCalledOnce();
        } finally {
            vi.restoreAllMocks();
            vi.unstubAllGlobals();
        }
    });

    it('creates a lesson with automatic next order', async () => {
        apiRequestMock.mockImplementation(({ method, url }: RequestConfig) => {
            if (method === 'GET') return Promise.resolve([]);
            if (
                method === 'POST'
                && url === '/api/admin/curriculum-versions/version-1/lessons'
            ) return Promise.resolve({ id: 'lesson-1' });
            throw new Error(`Unexpected request ${method} ${url}`);
        });

        renderPanel();
        await screen.findByText('لا توجد دروس حتى الآن.');
        fireEvent.click(screen.getByRole('button', { name: 'إضافة درس' }));
        fireEvent.change(screen.getByLabelText('عنوان الدرس الجديد'), {
            target: { value: 'النسب' },
        });
        expect(screen.queryByLabelText('ترتيب الدرس الجديد')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'حفظ الدرس' }));

        await waitFor(() => {
            expect(apiRequestMock).toHaveBeenCalledWith({
                method: 'POST',
                url: '/api/admin/curriculum-versions/version-1/lessons',
                data: {
                    title: 'النسب',
                    description: null,
                    display_order: 1,
                },
            });
        });
    });

    it('allows metadata editing for a published lesson in the draft curriculum', async () => {
        let current = lesson('published');
        apiRequestMock.mockImplementation(({
            method,
            url,
            data,
        }: RequestConfig) => {
            if (method === 'GET') return Promise.resolve([current]);
            if (method === 'PUT' && url === '/api/admin/lessons/lesson-1') {
                expect(data).toEqual({
                    title: 'النسب المعدلة',
                    description: 'مقدمة في النسب.',
                    display_order: 1,
                });
                current = {
                    ...current,
                    title: 'النسب المعدلة',
                };
                return Promise.resolve(current);
            }
            throw new Error(`Unexpected request ${method} ${url}`);
        });

        renderPanel();
        await screen.findByText('النسب والتناسب');
        fireEvent.click(screen.getByRole('button', {
            name: 'فتح الدرس النسب والتناسب',
        }));

        expect(screen.getByRole('button', {
            name: 'تعديل بيانات الدرس',
        })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', {
            name: 'تعديل بيانات الدرس',
        }));
        fireEvent.change(screen.getByLabelText('تعديل عنوان الدرس'), {
            target: { value: 'النسب المعدلة' },
        });
        fireEvent.click(screen.getByRole('button', {
            name: 'حفظ التعديلات',
        }));

        await waitFor(() => {
            expect(apiRequestMock).toHaveBeenCalledWith({
                method: 'PUT',
                url: '/api/admin/lessons/lesson-1',
                data: {
                    title: 'النسب المعدلة',
                    description: 'مقدمة في النسب.',
                    display_order: 1,
                },
            });
        });
    });

    it('filters lessons locally by search and lifecycle', async () => {
        apiRequestMock.mockResolvedValue([
            lesson('draft'),
            {
                ...lesson('published'),
                id: 'lesson-2',
                title: 'الجبر',
                description: 'مقدمة في الجبر.',
                display_order: 2,
            },
        ]);

        renderPanel();
        await screen.findByText('النسب والتناسب');
        fireEvent.change(screen.getByLabelText('البحث في الدروس'), {
            target: { value: 'الجبر' },
        });
        expect(screen.getByText('الجبر')).toBeInTheDocument();
        expect(screen.queryByText('النسب والتناسب')).not.toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('البحث في الدروس'), {
            target: { value: '' },
        });
        fireEvent.change(screen.getByLabelText('تصفية حالة الدروس'), {
            target: { value: 'published' },
        });
        expect(screen.getByText('الجبر')).toBeInTheDocument();
        expect(screen.queryByText('النسب والتناسب')).not.toBeInTheDocument();
    });

    it('keeps lessons read only when the curriculum version is not draft', async () => {
        apiRequestMock.mockResolvedValue([lesson('published')]);
        renderPanel({ ...draftVersion, status: 'published' });

        expect(await screen.findByText('النسب والتناسب')).toBeInTheDocument();
        expect(screen.getByText(
            'هذا المنهج للقراءة فقط؛ لا يمكن إنشاء الدروس أو تعديلها.',
        )).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'إضافة درس' }))
            .not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', {
            name: 'فتح الدرس النسب والتناسب',
        }));
        expect(screen.queryByRole('button', {
            name: 'تعديل بيانات الدرس',
        })).not.toBeInTheDocument();
    });
});
