import {
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query';
import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    fetchTeacherAssignments,
    fetchTeacherCurricula,
    fetchTeacherCurriculumVersions,
    teacherCurriculumVersionsKey,
} from './api';
import {
    TeacherContextSelector,
} from './TeacherContextSelector';

vi.mock('./api', async () => {
    const actual =
        await vi.importActual<
            typeof import('./api')
        >('./api');

    return {
        ...actual,
        fetchTeacherAssignments: vi.fn(),
        fetchTeacherCurricula: vi.fn(),
        fetchTeacherCurriculumVersions: vi.fn(),
    };
});

const assignmentsMock =
    vi.mocked(fetchTeacherAssignments);
const curriculaMock =
    vi.mocked(fetchTeacherCurricula);
const versionsMock =
    vi.mocked(fetchTeacherCurriculumVersions);

function assignment(
    id: string,
    status: 'active' | 'inactive' = 'active',
    subjectStatus: 'active' | 'inactive' = 'active',
) {
    return {
        id,
        teacher_user_id: 'teacher-a',
        subject: {
            id: 'subject-' + id,
            code: id,
            name: 'Subject ' + id,
            status: subjectStatus,
        },
        status,
        created_at: null,
        updated_at: null,
    };
}

function curriculum(
    id: string,
    assignmentId = 'assignment-a',
) {
    return {
        id,
        subject_id: 'subject-' + assignmentId,
        education_stage_id: null,
        teacher_subject_assignment_id: assignmentId,
        name: 'Curriculum ' + id,
    };
}

function version(
    id: string,
    curriculumId = 'curriculum-a',
) {
    return {
        id,
        curriculum_id: curriculumId,
        version_number: 1,
        label: 'Version ' + id,
        status: 'draft' as const,
    };
}

function renderSelector(
    overrides: Partial<
        React.ComponentProps<
            typeof TeacherContextSelector
        >
    > = {},
) {
    const client = new QueryClient({
        defaultOptions: {
            queries: {
                retry: false,
            },
        },
    });
    const onContextResolved = vi.fn();
    const onContextUnavailable = vi.fn();

    const view = render(
        <QueryClientProvider client={client}>
            <TeacherContextSelector
                authenticatedUserId="teacher-a"
                assignmentId={null}
                curriculumId={null}
                curriculumVersionId={null}
                onContextResolved={
                    onContextResolved
                }
                onContextUnavailable={
                    onContextUnavailable
                }
                {...overrides}
            />
        </QueryClientProvider>,
    );

    return {
        client,
        ...view,
        onContextResolved,
        onContextUnavailable,
    };
}

describe('TeacherContextSelector', () => {
    beforeEach(() => {
        assignmentsMock.mockReset();
        curriculaMock.mockReset();
        versionsMock.mockReset();
    });

    afterEach(() => {
        cleanup();
    });

    it('uses server ordering, keeps inactive assignments disabled, and resolves a full context', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
            assignment('assignment-b'),
            assignment(
                'assignment-inactive',
                'inactive',
            ),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);
        versionsMock.mockResolvedValue([
            version('version-a'),
            { ...version('version-b'), version_number: 2 },
        ]);

        const {
            onContextResolved,
        } = renderSelector();

        await waitFor(() => {
            expect(
                screen.getByRole('option', {
                    name: 'Subject assignment-a',
                }),
            ).toBeInTheDocument();
        });

        const options =
            screen.getAllByRole('option');

        expect(
            options.map((option) =>
                option.textContent,
            ),
        ).toEqual([
            'اختر المادة',
            'Subject assignment-a',
            'Subject assignment-b',
            'Subject assignment-inactive',
            'اختر المنهج',
            'اختر إصدار المنهج',
        ]);
        expect(
            screen.getByRole('option', {
                name: 'Subject assignment-inactive',
            }),
        ).toBeDisabled();
        const assignmentSelect = screen.getByRole('combobox', { name: 'تعيين المادة' });
        const curriculumSelect = screen.getByRole('combobox', { name: 'المنهج' });
        const versionSelect = screen.getByRole('combobox', { name: 'إصدار المنهج' });
        expect(assignmentSelect).toHaveAccessibleDescription('اختر تعيين المادة أولًا.');
        expect(curriculumSelect).not.toHaveAttribute('aria-describedby');
        expect(versionSelect).not.toHaveAttribute('aria-describedby');

        fireEvent.change(
            screen.getByLabelText('تعيين المادة'),
            {
                target: {
                    value: 'assignment-a',
                },
            },
        );

        await waitFor(() => {
            expect(
                screen.getByRole('option', {
                    name: 'Curriculum curriculum-a',
                }),
            ).toBeInTheDocument();
        });
        expect(assignmentSelect).not.toHaveAttribute('aria-describedby');
        expect(curriculumSelect).toHaveAccessibleDescription('يحدد المنهج الإصدارات المتاحة.');
        expect(versionSelect).not.toHaveAttribute('aria-describedby');

        fireEvent.change(
            screen.getByLabelText('المنهج'),
            {
                target: {
                    value: 'curriculum-a',
                },
            },
        );

        await waitFor(() => {
            expect(
                screen.getByRole('option', {
                    name: 'الإصدار 1 — Version version-a',
                }),
            ).toBeInTheDocument();
        });
        expect(curriculumSelect).not.toHaveAttribute('aria-describedby');
        expect(versionSelect).toHaveAccessibleDescription('يحدد إصدار المنهج أدوات التأليف المتاحة.');
        expect(versionSelect).toHaveValue('');
        expect(onContextResolved).not.toHaveBeenCalled();

        fireEvent.change(
            screen.getByLabelText('إصدار المنهج'),
            {
                target: {
                    value: 'version-a',
                },
            },
        );

        await waitFor(() => {
            expect(onContextResolved).toHaveBeenCalledWith({
                assignmentId: 'assignment-a',
                curriculumId: 'curriculum-a',
                curriculumVersionId: 'version-a',
                versionStatus: 'draft',
            });
        });
        for (const select of [assignmentSelect, curriculumSelect, versionSelect]) {
            expect(select).not.toHaveAttribute('aria-describedby');
        }
        expect(screen.queryByText('اختر تعيين المادة أولًا.')).not.toBeInTheDocument();
        expect(screen.queryByText('يحدد المنهج الإصدارات المتاحة.')).not.toBeInTheDocument();
        expect(screen.queryByText('يحدد إصدار المنهج أدوات التأليف المتاحة.')).not.toBeInTheDocument();
    });

    it.each(['draft', 'published'] as const)(
        'prefills one fresh %s version and requires an explicit guarded open',
        async (status) => {
            assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
            curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
            versionsMock.mockResolvedValue([{ ...version('version-a'), status }]);
            const beforeChange = vi.fn()
                .mockReturnValueOnce(true)
                .mockReturnValueOnce(false)
                .mockReturnValueOnce(true);
            const { onContextResolved } = renderSelector({
                assignmentId: 'assignment-a',
                onBeforeContextChange: beforeChange,
            });

            await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
            fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
            const open = await screen.findByRole('button', { name: 'فتح سياق التأليف' });
            expect(screen.getByLabelText('إصدار المنهج')).toHaveValue('version-a');
            expect(onContextResolved).not.toHaveBeenCalled();
            expect(beforeChange).toHaveBeenCalledTimes(1);
            expect(versionsMock).toHaveBeenCalledTimes(1);

            fireEvent.click(open);
            expect(onContextResolved).not.toHaveBeenCalled();
            expect(open).toBeInTheDocument();
            fireEvent.click(open);
            expect(beforeChange).toHaveBeenCalledTimes(3);
            expect(onContextResolved).toHaveBeenCalledExactlyOnceWith({
                assignmentId: 'assignment-a', curriculumId: 'curriculum-a',
                curriculumVersionId: 'version-a', versionStatus: status,
            });
            expect(open).not.toBeInTheDocument();
            expect(versionsMock).toHaveBeenCalledTimes(1);
        },
    );

    it.each([
        { state: 'empty', versions: [], feedback: 'لا توجد إصدارات متاحة لهذا المنهج.' },
        { state: 'retired', versions: [{ ...version('version-a'), status: 'retired' as const }] },
        { state: 'multiple', versions: [version('version-a'), { ...version('retired'), status: 'retired' as const }] },
        { state: 'wrong parent', versions: [version('version-a', 'curriculum-b')] },
        { state: 'malformed', versions: [{ ...version('version-a'), id: '' }], feedback: 'تعذر تحميل إصدارات المنهج.' },
        { state: '403', error: { status: 403 }, feedback: 'تعذر تحميل إصدارات المنهج.' },
        { state: '404', error: { status: 404 }, feedback: 'تعذر تحميل إصدارات المنهج.' },
    ])('does not prefill a $state result', async ({ state, versions, error, feedback }) => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        if (error) versionsMock.mockRejectedValue(error);
        else versionsMock.mockResolvedValue(versions ?? []);
        const { onContextResolved } = renderSelector({ assignmentId: 'assignment-a' });
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
        if (feedback) await screen.findByText(feedback);
        else await screen.findByRole('option', { name: 'الإصدار 1 — Version version-a' });
        const versionSelect = screen.getByLabelText('إصدار المنهج');
        expect(versionSelect).toHaveValue('');
        expect(screen.queryByRole('button', { name: 'فتح سياق التأليف' })).not.toBeInTheDocument();
        expect(onContextResolved).not.toHaveBeenCalled();
        if (state === 'retired') {
            fireEvent.change(versionSelect, { target: { value: 'version-a' } });
            expect(onContextResolved).toHaveBeenCalledWith(expect.objectContaining({
                curriculumVersionId: 'version-a', versionStatus: 'retired',
            }));
        }
    });

    it('does not prefill cached-only data or make another read for prefill', async () => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        const { client, onContextResolved } = renderSelector({ assignmentId: 'assignment-a' });
        const key = teacherCurriculumVersionsKey('teacher-a', 'assignment-a', 'curriculum-a');
        client.setQueryDefaults(key, { staleTime: Infinity });
        client.setQueryData(key, [version('version-a')]);
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
        await screen.findByRole('option', { name: 'الإصدار 1 — Version version-a' });
        expect(screen.getByLabelText('إصدار المنهج')).toHaveValue('');
        expect(versionsMock).not.toHaveBeenCalled();
        expect(onContextResolved).not.toHaveBeenCalled();
    });

    it('keeps an explicitly cleared version blank through refresh and permits manual choice', async () => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        versionsMock.mockResolvedValue([version('version-a')]);
        const { client, onContextResolved } = renderSelector({ assignmentId: 'assignment-a' });
        const key = teacherCurriculumVersionsKey('teacher-a', 'assignment-a', 'curriculum-a');
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
        await screen.findByRole('button', { name: 'فتح سياق التأليف' });
        const versionSelect = screen.getByLabelText('إصدار المنهج');
        fireEvent.change(versionSelect, { target: { value: '' } });
        await act(async () => { await client.invalidateQueries({ queryKey: key }); });
        expect(versionSelect).toHaveValue('');
        expect(screen.queryByRole('button', { name: 'فتح سياق التأليف' })).not.toBeInTheDocument();
        fireEvent.change(versionSelect, { target: { value: 'version-a' } });
        versionsMock.mockResolvedValue([version('version-a'), { ...version('version-b'), version_number: 2 }]);
        await act(async () => { await client.invalidateQueries({ queryKey: key }); });
        expect(versionSelect).toHaveValue('version-a');
        expect(onContextResolved).toHaveBeenCalledTimes(1);
    });

    it('discards an obsolete A response after selecting A, B and A again', async () => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a'), curriculum('curriculum-b')]);
        let resolveOld!: (versions: ReturnType<typeof version>[]) => void;
        let resolveNew!: (versions: ReturnType<typeof version>[]) => void;
        versionsMock
            .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
            .mockResolvedValueOnce([version('version-b', 'curriculum-b')])
            .mockReturnValueOnce(new Promise((resolve) => { resolveNew = resolve; }));
        const { onContextResolved } = renderSelector({ assignmentId: 'assignment-a' });
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        const curriculumSelect = screen.getByLabelText('المنهج');
        fireEvent.change(curriculumSelect, { target: { value: 'curriculum-a' } });
        await waitFor(() => expect(versionsMock).toHaveBeenCalledTimes(1));
        fireEvent.change(curriculumSelect, { target: { value: 'curriculum-b' } });
        await screen.findByRole('button', { name: 'فتح سياق التأليف' });
        fireEvent.change(curriculumSelect, { target: { value: 'curriculum-a' } });
        await waitFor(() => expect(versionsMock).toHaveBeenCalledTimes(3));
        expect(versionsMock.mock.calls[0][2]?.aborted).toBe(true);
        await act(async () => resolveOld([version('version-old')]));
        expect(screen.getByLabelText('إصدار المنهج')).toHaveValue('');
        expect(screen.queryByRole('button', { name: 'فتح سياق التأليف' })).not.toBeInTheDocument();
        await act(async () => resolveNew([version('version-current')]));
        await screen.findByRole('button', { name: 'فتح سياق التأليف' });
        expect(screen.getByLabelText('إصدار المنهج')).toHaveValue('version-current');
        expect(onContextResolved).not.toHaveBeenCalled();
    });

    it.each([
        { event: 'history entry', principal: 'teacher-a', navigationKey: 'history' },
        { event: 'principal change', principal: 'teacher-b', navigationKey: 'initial' },
    ])('drops a pending intent after a $event even if the scope IDs still match', async ({ principal, navigationKey }) => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        let resolveRead!: (versions: ReturnType<typeof version>[]) => void;
        versionsMock.mockReturnValue(new Promise((resolve) => { resolveRead = resolve; }));
        const view = renderSelector({ assignmentId: 'assignment-a', navigationKey: 'initial' });
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
        await waitFor(() => expect(versionsMock).toHaveBeenCalled());

        view.rerender(
            <QueryClientProvider client={view.client}>
                <TeacherContextSelector
                    authenticatedUserId={principal}
                    assignmentId="assignment-a"
                    curriculumId={null}
                    curriculumVersionId={null}
                    navigationKey={navigationKey}
                    onContextResolved={view.onContextResolved}
                    onContextUnavailable={view.onContextUnavailable}
                />
            </QueryClientProvider>,
        );
        await act(async () => resolveRead([version('version-a')]));
        await screen.findByRole('option', { name: 'الإصدار 1 — Version version-a' });
        expect(screen.getByLabelText('إصدار المنهج')).toHaveValue('');
        expect(screen.queryByRole('button', { name: 'فتح سياق التأليف' })).not.toBeInTheDocument();
        expect(view.onContextResolved).not.toHaveBeenCalled();
    });

    it('withdraws a prefill if its version list changes and permits a different manual choice', async () => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        versionsMock.mockResolvedValue([version('version-a')]);
        const { client, onContextResolved } = renderSelector({ assignmentId: 'assignment-a' });
        await screen.findByRole('option', { name: 'Curriculum curriculum-a' });
        fireEvent.change(screen.getByLabelText('المنهج'), { target: { value: 'curriculum-a' } });
        const open = await screen.findByRole('button', { name: 'فتح سياق التأليف' });
        versionsMock.mockResolvedValue([version('version-a'), { ...version('version-b'), version_number: 2 }]);
        await act(async () => {
            await client.invalidateQueries({
                queryKey: teacherCurriculumVersionsKey('teacher-a', 'assignment-a', 'curriculum-a'),
            });
        });
        await screen.findByRole('option', { name: 'الإصدار 2 — Version version-b' });
        const versionSelect = screen.getByLabelText('إصدار المنهج');
        expect(open).not.toBeInTheDocument();
        expect(versionSelect).toHaveValue('');
        expect(onContextResolved).not.toHaveBeenCalled();
        fireEvent.change(versionSelect, { target: { value: 'version-b' } });
        expect(onContextResolved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            curriculumVersionId: 'version-b',
        }));
    });

    it.each([
        { level: 'curriculum', empty: true, name: 'المنهج', message: 'لا توجد مناهج متاحة لهذا التعيين.' },
        { level: 'curriculum', empty: false, name: 'المنهج', message: 'تعذر تحميل المناهج.' },
        { level: 'version', empty: true, name: 'إصدار المنهج', message: 'لا توجد إصدارات متاحة لهذا المنهج.' },
        { level: 'version', empty: false, name: 'إصدار المنهج', message: 'تعذر تحميل إصدارات المنهج.' },
    ])('describes the disabled $level field using its only Feedback (empty: $empty)', async ({ level, empty, name, message }) => {
        assignmentsMock.mockResolvedValue([assignment('assignment-a')]);
        if (level === 'version') {
            curriculaMock.mockResolvedValue([curriculum('curriculum-a')]);
        }
        const mock = level === 'curriculum' ? curriculaMock : versionsMock;
        if (empty) {
            mock.mockResolvedValue([]);
        } else {
            mock.mockRejectedValue(new Error('Synthetic read failure'));
        }
        renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: level === 'version' ? 'curriculum-a' : null,
        });

        const feedback = await screen.findByText(message, { exact: true });
        const select = screen.getByRole('combobox', { name });
        expect(select).toBeDisabled();
        expect(select).toHaveAttribute('aria-describedby', feedback.id);
        expect(select).toHaveAccessibleDescription(message);
        expect(feedback).toHaveAttribute('role', empty ? 'status' : 'alert');
        expect(screen.getAllByText(message, { exact: true })).toHaveLength(1);
    });

    it('restores a valid scoped URL only after every parent collection validates it', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);
        versionsMock.mockResolvedValue([
            version('version-a'),
        ]);

        const {
            onContextResolved,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(onContextResolved).toHaveBeenCalledWith({
                assignmentId: 'assignment-a',
                curriculumId: 'curriculum-a',
                curriculumVersionId: 'version-a',
                versionStatus: 'draft',
            });
        });

        expect(curriculaMock).toHaveBeenCalledWith(
            'assignment-a',
            expect.any(AbortSignal),
        );
        expect(versionsMock).toHaveBeenCalledWith(
            'assignment-a',
            'curriculum-a',
            expect.any(AbortSignal),
        );
    });

    it('rejects cross-curriculum and invalid-version scoped routes without loading content APIs', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);
        versionsMock.mockResolvedValue([]);

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'missing-version',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });

        expect(versionsMock).toHaveBeenCalledWith(
            'assignment-a',
            'curriculum-a',
            expect.any(AbortSignal),
        );
    });


    it('rejects a cross-curriculum scoped route before it requests versions', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-b',
            curriculumVersionId: 'version-b',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });
        expect(versionsMock).not.toHaveBeenCalled();
    });

    it('shows an empty authorized curriculum collection without requesting versions', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([]);

        renderSelector();

        await waitFor(() => {
            expect(
                screen.getByLabelText('تعيين المادة'),
            ).toBeEnabled();
        });

        fireEvent.change(
            screen.getByLabelText('تعيين المادة'),
            {
                target: {
                    value: 'assignment-a',
                },
            },
        );

        await waitFor(() => {
            expect(
                screen.getByText(
                    'لا توجد مناهج متاحة لهذا التعيين.',
                ),
            ).toBeInTheDocument();
        });
        expect(versionsMock).not.toHaveBeenCalled();
    });


    it('uses a newly requested scoped route while delayed parent responses settle', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
            assignment('assignment-b'),
        ]);
        let resolveCurricula:
            (items: ReturnType<typeof curriculum>[]) => void =
                () => undefined;
        let resolveVersions:
            (items: ReturnType<typeof version>[]) => void =
                () => undefined;

        curriculaMock.mockImplementation(
            (assignmentId) => {
                if (assignmentId === 'assignment-a') {
                    return Promise.resolve([
                        curriculum('curriculum-a'),
                    ]);
                }

                return new Promise((resolve) => {
                    resolveCurricula = resolve;
                });
            },
        );
        versionsMock.mockImplementation(
            (_assignmentId, curriculumId) => {
                if (curriculumId === 'curriculum-a') {
                    return Promise.resolve([
                        version('version-a'),
                    ]);
                }

                return new Promise((resolve) => {
                    resolveVersions = resolve;
                });
            },
        );

        const view = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(view.onContextResolved).toHaveBeenCalledWith({
                assignmentId: 'assignment-a',
                curriculumId: 'curriculum-a',
                curriculumVersionId: 'version-a',
                versionStatus: 'draft',
            });
        });
        view.onContextResolved.mockClear();

        view.rerender(
            <QueryClientProvider client={view.client}>
                <TeacherContextSelector
                    authenticatedUserId="teacher-a"
                    assignmentId="assignment-b"
                    curriculumId="curriculum-b"
                    curriculumVersionId="version-b"
                    onContextResolved={
                        view.onContextResolved
                    }
                    onContextUnavailable={
                        view.onContextUnavailable
                    }
                />
            </QueryClientProvider>,
        );

        await waitFor(() => {
            expect(curriculaMock).toHaveBeenCalledWith(
                'assignment-b',
                expect.any(AbortSignal),
            );
        });
        expect(view.onContextResolved).not.toHaveBeenCalled();

        resolveCurricula([
            curriculum(
                'curriculum-b',
                'assignment-b',
            ),
        ]);

        await waitFor(() => {
            expect(versionsMock).toHaveBeenCalledWith(
                'assignment-b',
                'curriculum-b',
                expect.any(AbortSignal),
            );
        });
        expect(view.onContextResolved).not.toHaveBeenCalled();

        resolveVersions([
            version('version-b', 'curriculum-b'),
        ]);

        await waitFor(() => {
            expect(view.onContextResolved).toHaveBeenCalledTimes(1);
            expect(view.onContextResolved).toHaveBeenCalledWith({
                assignmentId: 'assignment-b',
                curriculumId: 'curriculum-b',
                curriculumVersionId: 'version-b',
                versionStatus: 'draft',
            });
        });
    });

    it('rejects a curriculum that is returned under the wrong assignment', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a', 'assignment-b'),
        ]);

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });
        expect(versionsMock).not.toHaveBeenCalled();
    });

    it('rejects a version that is returned under the wrong curriculum', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);
        versionsMock.mockResolvedValue([
            version('version-a', 'curriculum-b'),
        ]);

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });
    });

    it('rejects an active assignment whose subject is inactive', async () => {
        assignmentsMock.mockResolvedValue([
            assignment(
                'assignment-a',
                'active',
                'inactive',
            ),
        ]);

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });
        expect(curriculaMock).not.toHaveBeenCalled();
        expect(versionsMock).not.toHaveBeenCalled();
    });

    it('treats an asynchronously revoked assignment as unavailable', async () => {
        let resolveAssignments:
            (items: ReturnType<typeof assignment>[]) => void =
                () => undefined;

        assignmentsMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveAssignments = resolve;
                }),
        );

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        resolveAssignments([
            assignment(
                'assignment-a',
                'inactive',
            ),
        ]);

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalled();
        });
        expect(curriculaMock).not.toHaveBeenCalled();
        expect(versionsMock).not.toHaveBeenCalled();
    });

    it('cancels an obsolete curriculum request when assignment selection changes', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
            assignment('assignment-b'),
        ]);
        let firstSignal: AbortSignal | undefined;

        curriculaMock.mockImplementation(
            (assignmentId, signal) => {
                if (assignmentId === 'assignment-a') {
                    firstSignal = signal;

                    return new Promise(() => undefined);
                }

                return Promise.resolve([]);
            },
        );

        renderSelector();

        await waitFor(() => {
            expect(
                screen.getByLabelText(
                    'تعيين المادة',
                ),
            ).toBeEnabled();
        });

        fireEvent.change(
            screen.getByLabelText('تعيين المادة'),
            {
                target: {
                    value: 'assignment-a',
                },
            },
        );

        await waitFor(() => {
            expect(firstSignal).toBeDefined();
        });

        fireEvent.change(
            screen.getByLabelText('تعيين المادة'),
            {
                target: {
                    value: 'assignment-b',
                },
            },
        );

        await waitFor(() => {
            expect(firstSignal?.aborted).toBe(true);
        });
    });

    it('uses a principal-scoped assignment key after an account change', async () => {
        assignmentsMock
            .mockResolvedValueOnce([
                assignment('assignment-a'),
            ])
            .mockResolvedValueOnce([
                assignment('assignment-b'),
            ]);

        const view = renderSelector();

        await waitFor(() => {
            expect(
                screen.getByRole('option', {
                    name: 'Subject assignment-a',
                }),
            ).toBeInTheDocument();
        });

        view.rerender(
            <QueryClientProvider
                client={new QueryClient({
                    defaultOptions: {
                        queries: {
                            retry: false,
                        },
                    },
                })}
            >
                <TeacherContextSelector
                    authenticatedUserId="teacher-b"
                    assignmentId={null}
                    curriculumId={null}
                    curriculumVersionId={null}
                    onContextResolved={
                        view.onContextResolved
                    }
                    onContextUnavailable={
                        view.onContextUnavailable
                    }
                />
            </QueryClientProvider>,
        );

        await waitFor(() => {
            expect(
                screen.getByRole('option', {
                    name: 'Subject assignment-b',
                }),
            ).toBeInTheDocument();
        });
        expect(
            screen.queryByRole('option', {
                name: 'Subject assignment-a',
            }),
        ).not.toBeInTheDocument();
    });

    it('retains the current context when unsaved-change confirmation is rejected', async () => {
        const onBeforeContextChange = vi.fn(() => false);
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);

        renderSelector({
            onBeforeContextChange,
        });

        await screen.findByRole('option', {
            name: 'Subject assignment-a',
        });
        fireEvent.change(
            screen.getByLabelText('تعيين المادة'),
            {
                target: {
                    value: 'assignment-a',
                },
            },
        );

        expect(onBeforeContextChange).toHaveBeenCalledTimes(1);
        expect(
            screen.getByLabelText('تعيين المادة'),
        ).toHaveValue('');
        expect(curriculaMock).not.toHaveBeenCalled();
    });


    it('fails closed when the authoritative version refresh reports revocation', async () => {
        assignmentsMock.mockResolvedValue([
            assignment('assignment-a'),
        ]);
        curriculaMock.mockResolvedValue([
            curriculum('curriculum-a'),
        ]);
        versionsMock.mockRejectedValue({
            status: 404,
        });

        const {
            onContextUnavailable,
        } = renderSelector({
            assignmentId: 'assignment-a',
            curriculumId: 'curriculum-a',
            curriculumVersionId: 'version-a',
        });

        await waitFor(() => {
            expect(onContextUnavailable).toHaveBeenCalledTimes(1);
        });
    });

});
