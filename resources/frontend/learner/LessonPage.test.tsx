import {
    act,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query';
import {
    Link,
    MemoryRouter,
    Route,
    Routes,
} from 'react-router-dom';
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import {
    EduCoreApiError,
} from '../api/errors';

import {
    LessonPage,
} from './LessonPage';

const apiRequestMock = vi.fn();
const practiceCue = 'بعد قراءة الدرس، يمكنك التدرب على ما تعلمته من خلال الأنشطة الموجودة بالأسفل.';
const noPracticeMessage = 'لا توجد أنشطة تدريبية متاحة لهذا الدرس حاليًا.';

vi.mock('../api/client', () => ({
    apiRequest: (...args: unknown[]) =>
        apiRequestMock(...args),
}));

function renderPage(withNextLesson = false) {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: {
                retry: false,
            },
            mutations: {
                retry: false,
            },
        },
    });

    render(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter
                initialEntries={[
                    '/portal/student/lessons/lesson-1',
                ]}
            >
                {withNextLesson && <Link to="/portal/student/lessons/lesson-2">افتح الدرس التالي</Link>}
                <Routes>
                    <Route
                        path="/portal/student/lessons/:lessonId"
                        element={<LessonPage />}
                    />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return queryClient;
}

function lessonFixture() {
    return {
        id: 'lesson-1',
        curriculum_version_id:
            'version-1',
        title: 'درس النسب',
        description:
            'تعلم أساسيات النسب.',
        status: 'published',
        display_order: 1,
        published_revision: {
            id: 'revision-1',
            revision_number: 3,
            primary_topic_id:
                'topic-1',
            content_payload: {
                blocks: [
                    {
                        type: 'text',
                        value:
                            'النسبة تقارن بين مقدارين.',
                    },
                    {
                        type: 'text',
                        value:
                            'يمكن تبسيط النسبة بالقسمة.',
                    },
                ],
            },
            content_schema_version: 1,
            released_at:
                '2026-08-29T00:00:00Z',
        },
        practice_activities: [
            {
                id: 'practice-1',
                name: 'تدريب النسب',
                description:
                    'أسئلة تدريبية.',
                status: 'active',
            },
        ],
    };
}

function progressFixture(
    status:
        | 'in_progress'
        | 'completed',
) {
    return {
        id: 'progress-1',
        lesson_revision_id:
            'revision-1',
        status,
        started_at:
            '2026-08-29T00:00:00Z',
        completed_at:
            status === 'completed'
                ? '2026-08-29T00:10:00Z'
                : null,
    };
}

function installDefaultRequests(
    progress: ReturnType<
        typeof progressFixture
    > | null = null,
) {
    apiRequestMock.mockImplementation(
        ({
            method,
            url,
        }: {
            method: string;
            url: string;
        }) => {
            if (
                method === 'GET'
                && url
                    === '/api/lessons/lesson-1'
            ) {
                return Promise.resolve(
                    lessonFixture(),
                );
            }

            if (
                method === 'GET'
                && url
                    === '/api/lessons/lesson-1/progress'
            ) {
                return Promise.resolve(
                    progress,
                );
            }

            throw new Error(
                `Unexpected request ${method} ${url}`,
            );
        },
    );
}

function deferredProgress() {
    type Result = ReturnType<typeof progressFixture> | null;
    let resolve!: (value: Result) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<Result>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function progressError(status: number | null) {
    return new EduCoreApiError({
        code: 'progress_test_error',
        message: 'Progress request failed.',
        status,
        requestId: 'progress-request-test',
    });
}

function mockProgressRequests(...responses: Array<() => Promise<unknown>>) {
    const requests = vi.fn<() => Promise<unknown>>();
    for (const response of responses) {
        requests.mockImplementationOnce(response);
    }
    requests.mockImplementation(async () => {
        throw new Error('Unexpected extra progress request');
    });
    apiRequestMock.mockImplementation(async ({ method, url }) => {
        if (method === 'GET' && url === '/api/lessons/lesson-1') {
            return lessonFixture();
        }
        if (method === 'GET' && url === '/api/lessons/lesson-1/progress') {
            return requests();
        }
        throw new Error(`Unexpected request ${method} ${url}`);
    });
    return requests;
}

function refetchProgress(client: QueryClient) {
    return client.refetchQueries({ queryKey: ['learner', 'lesson-progress', 'lesson-1'] });
}

function expectNoProgressWrites() {
    expect(apiRequestMock.mock.calls.every(([request]) => request.method === 'GET')).toBe(true);
}

function expectNoWriteControls() {
    expect(screen.queryByRole('button', { name: 'ابدأ الدرس' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إكمال الدرس' })).not.toBeInTheDocument();
}

describe('LessonPage', () => {
    beforeEach(() => {
        apiRequestMock.mockReset();
    });

    it.each([0, 1, 2])('S2-01 guides the learner using the %i returned practice activities', async (count) => {
        const user = userEvent.setup();
        const lesson = lessonFixture();
        const activities = [
            { ...lesson.practice_activities[0], id: 'practice-z', name: 'تمارين إضافية' },
            { ...lesson.practice_activities[0], id: 'practice-a', name: 'تدريب النسب' },
        ].slice(0, count);
        installDefaultRequests();
        apiRequestMock.mockResolvedValueOnce({ ...lesson, practice_activities: activities });
        renderPage();

        const article = await screen.findByRole('article', { name: 'محتوى الدرس' });
        const start = await screen.findByRole('button', { name: 'ابدأ الدرس' });
        const practiceLinks = screen.getAllByRole('link').filter((link) =>
            link.getAttribute('href')?.startsWith('/portal/student/practice/'));
        expect(practiceLinks.map((link) => link.getAttribute('href')))
            .toEqual(activities.map((activity) => `/portal/student/practice/${activity.id}`));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        const follow = Node.DOCUMENT_POSITION_FOLLOWING;

        if (count > 0) {
            const cue = screen.getByText(practiceCue, { exact: true });
            expect(cue).toHaveTextContent(practiceCue);
            expect(start.compareDocumentPosition(cue) & follow).toBeTruthy();
            expect(cue.compareDocumentPosition(article) & follow).toBeTruthy();
            expect(cue.closest('[aria-live], [role="status"], [tabindex]')).toBeNull();
            expect(screen.queryByText(noPracticeMessage)).not.toBeInTheDocument();
            for (const [index, link] of practiceLinks.entries()) {
                expect(link).toHaveAccessibleName(new RegExp(activities[index].name));
                expect(article.compareDocumentPosition(link) & follow).toBeTruthy();
            }
        } else {
            const empty = screen.getByText(noPracticeMessage, { exact: true });
            expect(article.compareDocumentPosition(empty) & follow).toBeTruthy();
            expect(empty.closest('[aria-live], [role="status"], [tabindex]')).toBeNull();
            expect(screen.queryByText(practiceCue)).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /ممارسة|تدريب/ })).not.toBeInTheDocument();
        }

        start.focus();
        for (const link of practiceLinks) {
            await user.tab();
            expect(link).toHaveFocus();
        }
        await user.tab();
        expect(document.body).toHaveFocus();
        expect(apiRequestMock.mock.calls.map(([request]) => [request.method, request.url])).toEqual([
            ['GET', '/api/lessons/lesson-1'],
            ['GET', '/api/lessons/lesson-1/progress'],
        ]);
    });

    it('S2-01 withholds practice guidance during the initial lesson read', async () => {
        const request = new Promise(() => {});
        apiRequestMock.mockReturnValue(request);
        renderPage();

        expect(await screen.findByText('جار تحميل الدرس…')).toBeInTheDocument();
        expect(screen.queryByText(practiceCue)).not.toBeInTheDocument();
        expect(screen.queryByText(noPracticeMessage)).not.toBeInTheDocument();
        expect(apiRequestMock).toHaveBeenCalledTimes(1);
    });

    it.each([401, 403, 404, 500])('S2-01 withholds practice guidance after lesson HTTP %i', async (status) => {
        apiRequestMock.mockRejectedValue(new EduCoreApiError({
            status,
            code: 'lesson_read_failed',
            message: 'Lesson request failed.',
            requestId: null,
        }));
        renderPage();

        expect(await screen.findByText('تعذر تحميل الدرس.')).toBeInTheDocument();
        expect(screen.queryByText(practiceCue)).not.toBeInTheDocument();
        expect(screen.queryByText(noPracticeMessage)).not.toBeInTheDocument();
        expect(apiRequestMock).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['absent lesson', null],
        ['missing revision', { ...lessonFixture(), published_revision: null }],
        ['missing practice list', { ...lessonFixture(), practice_activities: null }],
        ['invalid activity', { ...lessonFixture(), practice_activities: [{ id: '', name: 'تدريب', status: 'active' }] }],
    ])('S2-01 withholds practice guidance for %s', async (_, response) => {
        apiRequestMock.mockResolvedValue(response);
        renderPage();

        expect(await screen.findByText('تعذر تحميل الدرس.')).toBeInTheDocument();
        expect(screen.queryByText(practiceCue)).not.toBeInTheDocument();
        expect(screen.queryByText(noPracticeMessage)).not.toBeInTheDocument();
        expect(apiRequestMock).toHaveBeenCalledTimes(1);
    });

    it('S01-02 renders the published revision and confirmed not-started progress state', async () => {
        installDefaultRequests(null);

        renderPage();

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'درس النسب',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'النسبة تقارن بين مقدارين.',
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'يمكن تبسيط النسبة بالقسمة.',
            ),
        ).toBeInTheDocument();

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'لم يبدأ',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByRole(
                'button',
                {
                    name: 'ابدأ الدرس',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('link', {
                name:
                    /تدريب النسب.*فتح الممارسة/s,
            }),
        ).toHaveAttribute(
            'href',
            '/portal/student/practice/practice-1',
        );

        expect(
            screen.getByRole('link', {
                name:
                    'العودة إلى المنهج',
            }),
        ).toHaveAttribute(
            'href',
            '/portal/student/curriculum/version-1',
        );
    });

    it('starts lesson progress and updates the visible state', async () => {
        apiRequestMock.mockImplementation(
            ({
                method,
                url,
            }: {
                method: string;
                url: string;
            }) => {
                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1'
                ) {
                    return Promise.resolve(
                        lessonFixture(),
                    );
                }

                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    return Promise.resolve(
                        null,
                    );
                }

                if (
                    method === 'POST'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    return Promise.resolve(
                        progressFixture(
                            'in_progress',
                        ),
                    );
                }

                throw new Error(
                    `Unexpected request ${method} ${url}`,
                );
            },
        );

        renderPage();

        fireEvent.click(
            await screen.findByRole(
                'button',
                {
                    name: 'ابدأ الدرس',
                },
            ),
        );

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'قيد التقدم',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByRole(
                'button',
                {
                    name: 'إكمال الدرس',
                },
            ),
        ).toBeInTheDocument();

        expect(
            apiRequestMock,
        ).toHaveBeenCalledWith({
            method: 'POST',
            url:
                '/api/lessons/lesson-1/progress',
            data: {},
        });
    });

    it('completes in-progress lesson and shows completed state', async () => {
        apiRequestMock.mockImplementation(
            ({
                method,
                url,
            }: {
                method: string;
                url: string;
            }) => {
                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1'
                ) {
                    return Promise.resolve(
                        lessonFixture(),
                    );
                }

                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    return Promise.resolve(
                        progressFixture(
                            'in_progress',
                        ),
                    );
                }

                if (
                    method === 'POST'
                    && url
                        === '/api/lessons/lesson-1/complete'
                ) {
                    return Promise.resolve(
                        progressFixture(
                            'completed',
                        ),
                    );
                }

                throw new Error(
                    `Unexpected request ${method} ${url}`,
                );
            },
        );

        renderPage();

        fireEvent.click(
            await screen.findByRole(
                'button',
                {
                    name: 'إكمال الدرس',
                },
            ),
        );

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'مكتمل',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'تم تسجيل إكمال النسخة المنشورة الحالية من الدرس.',
            ),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole(
                'button',
                {
                    name: 'إكمال الدرس',
                },
            ),
        ).not.toBeInTheDocument();
    });

    it('keeps lesson readable when progress loading fails and can retry', async () => {
        let progressRequests = 0;

        apiRequestMock.mockImplementation(
            ({
                method,
                url,
            }: {
                method: string;
                url: string;
            }) => {
                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1'
                ) {
                    return Promise.resolve(
                        lessonFixture(),
                    );
                }

                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    progressRequests += 1;

                    if (
                        progressRequests === 1
                    ) {
                        return Promise.reject(
                            new EduCoreApiError({
                                code:
                                    'internal_error',
                                message:
                                    'Failure.',
                                status: 500,
                                requestId:
                                    'progress-request-1',
                            }),
                        );
                    }

                    return Promise.resolve(
                        progressFixture(
                            'in_progress',
                        ),
                    );
                }

                throw new Error(
                    `Unexpected request ${method} ${url}`,
                );
            },
        );

        renderPage();

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'درس النسب',
                },
            ),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'النسبة تقارن بين مقدارين.',
            ),
        ).toBeInTheDocument();

        expect(
            await screen.findByText(
                /progress-request-1/,
            ),
        ).toBeInTheDocument();

        fireEvent.click(
            screen.getByRole(
                'button',
                {
                    name: 'إعادة المحاولة',
                },
            ),
        );

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'قيد التقدم',
                },
            ),
        ).toBeInTheDocument();

        expect(
            progressRequests,
        ).toBe(2);
    });

    it('S01-01 keeps the article and practice readable while progress first loads', async () => {
        const pending = deferredProgress();
        mockProgressRequests(() => pending.promise);
        renderPage();

        expect(await screen.findByRole('heading', { name: 'جار تحميل الحالة…' })).toBeVisible();
        expect(screen.getByRole('article', { name: 'محتوى الدرس' })).toBeVisible();
        expect(screen.getByRole('link', { name: /تدريب النسب/ })).toBeVisible();
        expect(screen.queryByText('لم يبدأ')).not.toBeInTheDocument();
        expectNoWriteControls();

        await act(async () => pending.resolve(null));
        expect(await screen.findByRole('heading', { name: 'لم يبدأ' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'ابدأ الدرس' })).toBeEnabled();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expectNoProgressWrites();
    });

    it.each([
        ['in_progress', 'قيد التقدم'],
        ['completed', 'مكتمل'],
    ] as const)('S01-03 shows only confirmed progress for %s', async (status, label) => {
        mockProgressRequests(async () => progressFixture(status));
        renderPage();

        expect(await screen.findByRole('heading', { name: label })).toBeVisible();
        const complete = screen.queryByRole('button', { name: 'إكمال الدرس' });
        const confirmation = screen.queryByText(/تم تسجيل إكمال/);
        if (status === 'completed') {
            expect(complete).not.toBeInTheDocument();
            expect(confirmation).toBeVisible();
        } else {
            expect(complete).toBeEnabled();
            expect(confirmation).not.toBeInTheDocument();
        }
        expectNoProgressWrites();
    });

    it.each([500, null])('S01-04 distinguishes initial progress failure (%s) from null', async (status) => {
        mockProgressRequests(async () => { throw progressError(status); });
        renderPage();

        expect(await screen.findByRole('heading', { name: 'تعذر تحميل حالة التقدم' })).toBeVisible();
        expect(screen.getByRole('alert')).toHaveTextContent('progress-request-test');
        expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeEnabled();
        expect(screen.getByRole('article', { name: 'محتوى الدرس' })).toBeVisible();
        expect(screen.queryByText('لم يبدأ')).not.toBeInTheDocument();
        expectNoWriteControls();
        expectNoProgressWrites();
    });

    it.each([
        [null, 'لم يبدأ', false],
        ['in_progress', 'قيد التقدم', true],
    ] as const)('S01-05 keeps Retry focused while busy and settles to %s', async (status, label, moveFocus) => {
        const user = userEvent.setup();
        const pending = deferredProgress();
        const requests = mockProgressRequests(
            async () => { throw progressError(500); },
            () => pending.promise,
        );
        renderPage();

        const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
        retry.focus();
        await user.keyboard('{Enter}{Enter}');
        expect(screen.getByRole('heading', { name: 'جار إعادة تحميل حالة التقدم…' })).toBeVisible();
        expect(screen.getByText('جار إعادة تحميل حالة التقدم…', { selector: '[role="status"]' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(retry).toHaveFocus();
        expect(retry).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(retry);
        expect(requests).toHaveBeenCalledTimes(2);
        expectNoWriteControls();

        const backLink = screen.getByRole('link', { name: 'العودة إلى المنهج' });
        if (moveFocus) {
            backLink.focus();
        }
        await act(async () => pending.resolve(status ? progressFixture(status) : null));
        const heading = await screen.findByRole('heading', { name: label });
        await waitFor(() => expect(moveFocus ? backLink : heading).toHaveFocus());
        expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).not.toBeInTheDocument();
        expectNoProgressWrites();
    });

    it('S01-06 retains Retry and focus after a failed retry and permits another attempt', async () => {
        const pending = deferredProgress();
        const requests = mockProgressRequests(
            async () => { throw progressError(500); },
            () => pending.promise,
            async () => null,
        );
        renderPage();

        const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
        retry.focus();
        fireEvent.click(retry);
        await act(async () => pending.reject(progressError(null)));

        await waitFor(() => expect(retry).not.toHaveAttribute('aria-disabled'));
        expect(retry).toHaveFocus();
        expect(screen.getByRole('alert')).toHaveTextContent('progress-request-test');
        expectNoWriteControls();
        fireEvent.click(retry);
        expect(await screen.findByRole('heading', { name: 'لم يبدأ' })).toBeVisible();
        expect(requests).toHaveBeenCalledTimes(3);
        expectNoProgressWrites();
    });

    it.each([
        ['in_progress', 'قيد التقدم'],
        ['completed', 'مكتمل'],
        [null, 'لم يبدأ'],
    ] as const)('S01-07/08 labels last-known %s after a failed refresh', async (status, label) => {
        const pending = deferredProgress();
        mockProgressRequests(
            async () => status ? progressFixture(status) : null,
            async () => { throw progressError(500); },
            () => pending.promise,
        );
        const client = renderPage();

        expect(await screen.findByRole('heading', { name: label })).toBeVisible();
        await act(async () => refetchProgress(client));
        expect(await screen.findByRole('heading', { name: 'تعذر تحديث حالة التقدم' })).toBeVisible();
        expect(screen.getByText(`آخر حالة معروفة: ${label}`)).toBeVisible();
        expect(screen.queryByText(/تم تسجيل إكمال/)).not.toBeInTheDocument();
        expectNoWriteControls();

        fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
        expect(screen.getByText(`آخر حالة معروفة: ${label}`)).toBeVisible();
        expectNoWriteControls();
        await act(async () => pending.resolve(null));
        expect(await screen.findByRole('heading', { name: 'لم يبدأ' })).toBeVisible();
        expect(screen.queryByText(/آخر حالة معروفة/)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'ابدأ الدرس' })).toBeEnabled();
        expectNoProgressWrites();
    });

    it('S01-09 ignores a late retry after navigating to another lesson', async () => {
        const previous = deferredProgress();
        const next = deferredProgress();
        const lesson = lessonFixture();
        let reads = 0;
        let previousSignal: AbortSignal | undefined;
        apiRequestMock.mockImplementation(async ({ method, url, signal }) => {
            if (method === 'GET' && url === '/api/lessons/lesson-1') return lesson;
            if (method === 'GET' && url === '/api/lessons/lesson-1/progress') {
                if (reads++ === 0) throw progressError(500);
                previousSignal = signal;
                return previous.promise;
            }
            if (method === 'GET' && url === '/api/lessons/lesson-2') {
                return { ...lesson, id: 'lesson-2', title: 'درس جديد' };
            }
            if (method === 'GET' && url === '/api/lessons/lesson-2/progress') return next.promise;
            throw new Error(`Unexpected request ${method} ${url}`);
        });
        renderPage(true);

        fireEvent.click(await screen.findByRole('button', { name: 'إعادة المحاولة' }));
        expect(await screen.findByRole('heading', { name: 'جار إعادة تحميل حالة التقدم…' })).toBeVisible();
        fireEvent.click(screen.getByRole('link', { name: 'افتح الدرس التالي' }));
        expect(await screen.findByRole('heading', { name: 'درس جديد' })).toBeVisible();

        expect(previousSignal?.aborted).toBe(true);
        await act(async () => previous.resolve(progressFixture('completed')));
        expect(screen.getByRole('heading', { name: 'جار تحميل الحالة…' })).toBeVisible();
        expect(screen.queryByRole('heading', { name: 'مكتمل' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).not.toBeInTheDocument();
        expectNoWriteControls();
        await act(async () => next.resolve(null));
        expect(await screen.findByRole('heading', { name: 'لم يبدأ' })).toBeVisible();
        expectNoProgressWrites();
    });

    it.each(['completed', null] as const)('S01-09 revalidates %s on a changed published revision', async (status) => {
        const pending = deferredProgress();
        const requests = mockProgressRequests(
            async () => status ? progressFixture(status) : null,
            () => pending.promise,
            async () => ({ ...progressFixture('in_progress'), lesson_revision_id: 'revision-2' }),
        );
        const client = renderPage();

        expect(await screen.findByRole('heading', { name: status ? 'مكتمل' : 'لم يبدأ' })).toBeVisible();
        const lesson = lessonFixture();
        act(() => client.setQueryData(['learner', 'lesson', 'lesson-1'], {
            ...lesson,
            published_revision: { ...lesson.published_revision, id: 'revision-2' },
        }));
        expect(await screen.findByRole('heading', { name: 'جار تحميل الحالة…' })).toBeVisible();
        expect(screen.queryByText(/آخر حالة معروفة|تم تسجيل إكمال|^لم يبدأ$/)).not.toBeInTheDocument();
        expectNoWriteControls();

        await act(async () => pending.resolve(progressFixture('completed')));
        expect(await screen.findByRole('heading', { name: 'تعذر تحميل حالة التقدم' })).toBeVisible();
        expectNoWriteControls();
        fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
        expect(await screen.findByRole('heading', { name: 'قيد التقدم' })).toBeVisible();
        expect(requests).toHaveBeenCalledTimes(3);
        expectNoProgressWrites();
    });

    it.each([401, 403, 404])('S01-10 suppresses cached progress after HTTP %s and subsequent failure', async (status) => {
        mockProgressRequests(
            async () => progressFixture('completed'),
            async () => { throw progressError(status); },
            async () => { throw progressError(500); },
            async () => null,
        );
        const client = renderPage();

        expect(await screen.findByRole('heading', { name: 'مكتمل' })).toBeVisible();
        await act(async () => refetchProgress(client));
        expect(await screen.findByRole('heading', { name: 'تعذر تحميل حالة التقدم' })).toBeVisible();
        expect(screen.queryByText(/آخر حالة معروفة|تم تسجيل إكمال/)).not.toBeInTheDocument();
        expect(screen.getByRole('article', { name: 'محتوى الدرس' })).toBeVisible();
        expectNoWriteControls();

        const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
        fireEvent.click(retry);
        await waitFor(() => expect(retry).not.toHaveAttribute('aria-disabled'));
        expect(screen.getByRole('heading', { name: 'تعذر تحميل حالة التقدم' })).toBeVisible();
        expect(screen.queryByText(/آخر حالة معروفة|تم تسجيل إكمال/)).not.toBeInTheDocument();
        expectNoWriteControls();

        fireEvent.click(retry);
        expect(await screen.findByRole('heading', { name: 'لم يبدأ' })).toBeVisible();
        expectNoProgressWrites();
    });

    it('S01-10 withholds progress when an explicit write loses learner access', async () => {
        let reads = 0;
        apiRequestMock.mockImplementation(async ({ method, url }) => {
            if (method === 'GET' && url === '/api/lessons/lesson-1') return lessonFixture();
            if (method === 'GET' && url === '/api/lessons/lesson-1/progress') {
                reads += 1;
                return progressFixture('in_progress');
            }
            if (method === 'POST' && url === '/api/lessons/lesson-1/complete') {
                throw progressError(403);
            }
            throw new Error(`Unexpected request ${method} ${url}`);
        });
        renderPage();

        fireEvent.click(await screen.findByRole('button', { name: 'إكمال الدرس' }));
        expect(await screen.findByRole('heading', { name: 'تعذر تحميل حالة التقدم' })).toBeVisible();
        expect(screen.getByRole('alert')).toHaveTextContent('progress-request-test');
        expect(screen.queryByText(/آخر حالة معروفة|قيد التقدم/)).not.toBeInTheDocument();
        expectNoWriteControls();

        fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
        expect(await screen.findByRole('heading', { name: 'قيد التقدم' })).toBeVisible();
        expect(reads).toBe(2);
        expect(apiRequestMock.mock.calls.filter(([request]) => request.method === 'POST')).toHaveLength(1);
    });

    it.each([
        [null, 'ابدأ الدرس', 'progress'],
        ['in_progress', 'إكمال الدرس', 'complete'],
    ] as const)('S01-11 retains confirmed progress after an explicit %s write fails', async (status, action, endpoint) => {
        const pending = deferredProgress();
        apiRequestMock.mockImplementation(async ({ method, url }) => {
            if (method === 'GET' && url === '/api/lessons/lesson-1') return lessonFixture();
            if (method === 'GET' && url === '/api/lessons/lesson-1/progress') {
                return status ? progressFixture(status) : null;
            }
            if (method === 'POST' && url === `/api/lessons/lesson-1/${endpoint}`) return pending.promise;
            throw new Error(`Unexpected request ${method} ${url}`);
        });
        renderPage();

        const button = await screen.findByRole('button', { name: action });
        expectNoProgressWrites();
        fireEvent.click(button);
        await waitFor(() => expect(button).toBeDisabled());
        await act(async () => pending.reject(progressError(500)));
        expect(await screen.findByRole('alert')).toHaveTextContent('progress-request-test');
        expect(screen.getByRole('heading', { name: status ? 'قيد التقدم' : 'لم يبدأ' })).toBeVisible();
        expect(screen.getByRole('button', { name: action })).toBeEnabled();
        expect(apiRequestMock.mock.calls.map(([request]) => [request.method, request.url]).filter(([method]) => method === 'POST'))
            .toEqual([['POST', `/api/lessons/lesson-1/${endpoint}`]]);
    });

    it('does not invent rendering for unsupported payloads', async () => {
        const baseLesson =
            lessonFixture();

        const lesson = {
            ...baseLesson,
            published_revision: {
                ...baseLesson
                    .published_revision,
                content_payload: {
                    widgets: [
                        {
                            kind:
                                'unknown',
                        },
                    ],
                },
            },
        };

        apiRequestMock.mockImplementation(
            ({
                method,
                url,
            }: {
                method: string;
                url: string;
            }) => {
                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1'
                ) {
                    return Promise.resolve(
                        lesson,
                    );
                }

                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    return Promise.resolve(
                        null,
                    );
                }

                throw new Error(
                    `Unexpected request ${method} ${url}`,
                );
            },
        );

        renderPage();

        expect(
            await screen.findByText(
                'محتوى هذا الدرس يستخدم تنسيقًا لم يتم عرضه بعد في واجهة المتعلم.',
            ),
        ).toBeInTheDocument();
    });

    it('renders legacy and partial content in order without writing progress', async () => {
        const lesson = lessonFixture();
        apiRequestMock.mockImplementation(({ method, url }: { method: string; url: string }) => {
            if (method === 'GET' && url === '/api/lessons/lesson-1') {
                return Promise.resolve({
                    ...lesson,
                    published_revision: {
                        ...lesson.published_revision,
                        content_payload: { blocks: [
                            { type: 'paragraph', text: 'فقرة قديمة\n🌱' },
                            { type: 'widget', text: 'محتوى مخفي' },
                            { type: 'text', value: 'فقرة حديثة 𐐷', metadata: ['keep'] },
                        ] },
                    },
                });
            }
            if (method === 'GET' && url === '/api/lessons/lesson-1/progress') return Promise.resolve(null);
            throw new Error(`Unexpected request ${method} ${url}`);
        });

        renderPage();
        const article = await screen.findByRole('article', { name: 'محتوى الدرس' });
        expect(article).toHaveAttribute('dir', 'rtl');
        expect([...article.querySelectorAll('.lesson-article__paragraph')].map((item) => item.textContent))
            .toEqual(['فقرة قديمة\n🌱', 'فقرة حديثة 𐐷']);
        expect(screen.getByText(/بعض محتوى هذا الدرس/)).toBeVisible();
        expect(screen.queryByText('محتوى مخفي')).not.toBeInTheDocument();
        expect(article.querySelector('button')).toBeNull();
        expect(apiRequestMock.mock.calls.map(([request]) => [request.method, request.url])).toEqual([
            ['GET', '/api/lessons/lesson-1'],
            ['GET', '/api/lessons/lesson-1/progress'],
        ]);
    });

    it('shows request id and retries a failed lesson request', async () => {
        let lessonRequests = 0;

        apiRequestMock.mockImplementation(
            ({
                method,
                url,
            }: {
                method: string;
                url: string;
            }) => {
                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1'
                ) {
                    lessonRequests += 1;

                    if (
                        lessonRequests === 1
                    ) {
                        return Promise.reject(
                            new EduCoreApiError({
                                code:
                                    'internal_error',
                                message:
                                    'Failure.',
                                status: 500,
                                requestId:
                                    'lesson-request-1',
                            }),
                        );
                    }

                    return Promise.resolve(
                        lessonFixture(),
                    );
                }

                if (
                    method === 'GET'
                    && url
                        === '/api/lessons/lesson-1/progress'
                ) {
                    return Promise.resolve(
                        null,
                    );
                }

                throw new Error(
                    `Unexpected request ${method} ${url}`,
                );
            },
        );

        renderPage();

        expect(
            await screen.findByText(
                /lesson-request-1/,
            ),
        ).toBeInTheDocument();

        fireEvent.click(
            screen.getByRole(
                'button',
                {
                    name:
                        'إعادة المحاولة',
                },
            ),
        );

        await waitFor(() => {
            expect(
                lessonRequests,
            ).toBe(2);
        });

        expect(
            await screen.findByRole(
                'heading',
                {
                    name: 'درس النسب',
                },
            ),
        ).toBeInTheDocument();
    });
});
