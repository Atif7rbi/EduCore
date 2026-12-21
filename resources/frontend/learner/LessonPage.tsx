import {
    useMutation,
    useQuery,
    useQueryClient,
} from '@tanstack/react-query';
import { type Ref, useEffect, useRef, useState } from 'react';
import {
    Link,
    useParams,
} from 'react-router-dom';

import {
    apiRequest,
} from '../api/client';
import {
    EduCoreApiError,
} from '../api/errors';
import { LessonArticle } from '../lesson/LessonArticle';
import {
    Button,
    Feedback,
    Surface,
} from '../ui';

interface LessonPracticeActivity {
    id: string;
    name: string;
    description: string | null;
    status: 'active';
}

interface PublishedRevision {
    id: string;
    revision_number: number;
    primary_topic_id: string;
    content_payload: unknown;
    content_schema_version: number;
    released_at: string | null;
}

interface Lesson {
    id: string;
    curriculum_version_id: string;
    title: string;
    description: string | null;
    status: 'published';
    display_order: number;
    published_revision: PublishedRevision;
    practice_activities: LessonPracticeActivity[];
}

interface LessonProgress {
    id: string;
    lesson_revision_id: string;
    status:
        | 'in_progress'
        | 'completed';
    started_at: string | null;
    completed_at: string | null;
}

function lessonQueryKey(
    lessonId: string,
) {
    return [
        'learner',
        'lesson',
        lessonId,
    ] as const;
}

function lessonProgressQueryKey(lessonId: string, revisionId: string) {
    return [
        'learner',
        'lesson-progress',
        lessonId,
        revisionId,
    ] as const;
}

async function fetchLesson(
    lessonId: string,
): Promise<Lesson> {
    const lesson = await apiRequest<Lesson>({
        method: 'GET',
        url: `/api/lessons/${lessonId}`,
    });

    if (
        !lesson
        || lesson.id !== lessonId
        || lesson.status !== 'published'
        || typeof lesson.curriculum_version_id !== 'string'
        || !lesson.curriculum_version_id.trim()
        || typeof lesson.title !== 'string'
        || !lesson.title.trim()
        || (lesson.description != null && typeof lesson.description !== 'string')
        || typeof lesson.published_revision?.id !== 'string'
        || !lesson.published_revision.id.trim()
        || !Number.isInteger(lesson.published_revision.content_schema_version)
        || !('content_payload' in lesson.published_revision)
        || !Array.isArray(lesson.practice_activities)
        || lesson.practice_activities.some((activity) =>
            activity?.status !== 'active'
            || typeof activity.id !== 'string'
            || !activity.id.trim()
            || typeof activity.name !== 'string'
            || !activity.name.trim()
            || (activity.description != null && typeof activity.description !== 'string'))
    ) {
        throw new Error('Invalid published lesson response.');
    }

    return lesson;
}

async function fetchLessonProgress(
    lessonId: string,
    signal: AbortSignal,
): Promise<LessonProgress | null> {
    return apiRequest<LessonProgress | null>({
        method: 'GET',
        signal,
        url:
            `/api/lessons/${lessonId}/progress`,
    });
}

async function startLessonProgress(
    lessonId: string,
): Promise<LessonProgress> {
    return apiRequest<LessonProgress>({
        method: 'POST',
        url:
            `/api/lessons/${lessonId}/progress`,
        data: {},
    });
}

async function completeLessonProgress(
    lessonId: string,
): Promise<LessonProgress> {
    return apiRequest<LessonProgress>({
        method: 'POST',
        url:
            `/api/lessons/${lessonId}/complete`,
        data: {},
    });
}

function ProgressFailure({
    error,
    retry,
    retryPending = false,
    retryButton,
}: {
    error: unknown;
    retry?: () => void;
    retryPending?: boolean;
    retryButton?: Ref<HTMLButtonElement>;
}) {
    const apiError =
        error instanceof EduCoreApiError
            ? error
            : null;

    return (
        <Feedback tone="danger" role={retryPending ? undefined : 'alert'}>
            <div className="learner-read-error">
                <div className={retryPending ? 'invisible' : undefined} aria-hidden={retryPending || undefined}>
                    <strong>
                        تعذر تحديث حالة تقدم الدرس.
                    </strong>

                    <p>
                        يمكنك متابعة قراءة الدرس ثم إعادة المحاولة.
                    </p>

                    {apiError?.requestId ? (
                        <p className="learner-read-request-id">
                            رقم الطلب: {apiError.requestId}
                        </p>
                    ) : null}
                </div>

                {retry ? (
                    <Button
                        size="sm"
                        variant="secondary"
                        ref={retryButton}
                        aria-disabled={retryPending || undefined}
                        onClick={retry}
                    >
                        إعادة المحاولة
                    </Button>
                ) : null}
            </div>
        </Feedback>
    );
}

type CachedProgress = LessonProgress | null | 'unavailable';

class ProgressRevisionMismatch extends Error {}

function shouldWithholdCachedProgress(error: unknown) {
    return error instanceof ProgressRevisionMismatch
        || (error instanceof EduCoreApiError
            && (error.status === 401 || error.status === 403 || error.status === 404));
}

function progressLabel(progress: LessonProgress | null) {
    if (progress === null) {
        return 'لم يبدأ';
    }

    return progress.status === 'completed' ? 'مكتمل' : 'قيد التقدم';
}

function LessonProgressPanel({
    lessonId,
    revisionId,
}: {
    lessonId: string;
    revisionId: string;
}) {
    const queryClient = useQueryClient();
    const queryKey = lessonProgressQueryKey(lessonId, revisionId);
    const [retry, setRetry] = useState<{ error: unknown } | null>(null);
    const retrying = retry !== null;
    const retryInFlight = useRef(false);
    const retryButton = useRef<HTMLButtonElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const restoreFocus = useRef(false);

    function withholdCachedProgress() {
        if (queryClient.getQueryData(queryKey) !== undefined) {
            // A subsequent network failure must not revive data after an access denial.
            queryClient.setQueryData<CachedProgress>(queryKey, 'unavailable');
        }
    }

    function verifyRevision(progress: LessonProgress | null) {
        if (progress !== null && progress.lesson_revision_id !== revisionId) {
            throw new ProgressRevisionMismatch();
        }
    }

    const progressQuery = useQuery<CachedProgress>({
        queryKey,
        // Keep last-known progress for the open panel, including during recovery.
        gcTime: 0,
        queryFn: async ({ signal }) => {
            try {
                const progress = await fetchLessonProgress(lessonId, signal);
                verifyRevision(progress);
                return progress;
            } catch (error) {
                if (shouldWithholdCachedProgress(error)) {
                    withholdCachedProgress();
                }
                throw error;
            }
        },
    });

    function recordProgress(progress: LessonProgress) {
        if (progress.lesson_revision_id !== revisionId) {
            withholdCachedProgress();
            return;
        }
        queryClient.setQueryData<CachedProgress>(queryKey, progress);
    }

    function handleWriteFailure(error: unknown) {
        if (shouldWithholdCachedProgress(error)) {
            withholdCachedProgress();
        }
    }

    const startMutation = useMutation({
        mutationFn: () => startLessonProgress(lessonId),
        onSuccess: recordProgress,
        onError: handleWriteFailure,
    });
    const completeMutation = useMutation({
        mutationFn: () => completeLessonProgress(lessonId),
        onSuccess: recordProgress,
        onError: handleWriteFailure,
    });

    useEffect(() => {
        if (!retrying && restoreFocus.current) {
            restoreFocus.current = false;
            if (document.activeElement === document.body) {
                heading.current?.focus();
            }
        }
    }, [retrying]);

    async function retryProgress() {
        if (retryInFlight.current) {
            return;
        }

        retryInFlight.current = true;
        setRetry({ error: progressQuery.error ?? blockedWrite });
        if (shouldWithholdCachedProgress(startMutation.error)) {
            startMutation.reset();
        }
        if (shouldWithholdCachedProgress(completeMutation.error)) {
            completeMutation.reset();
        }
        try {
            const result = await progressQuery.refetch({ cancelRefetch: false });
            restoreFocus.current = result.isSuccess
                && result.data !== 'unavailable'
                && retryButton.current !== null
                && document.activeElement === retryButton.current;
        } finally {
            retryInFlight.current = false;
            setRetry(null);
        }
    }

    const cached = progressQuery.data;
    const progress = cached === 'unavailable' ? undefined : cached;
    const blockedWrite = [startMutation.error, completeMutation.error]
        .find(shouldWithholdCachedProgress);
    const readFailed = progressQuery.isError || cached === 'unavailable';
    const showFailure = readFailed || blockedWrite !== undefined;
    const lastKnown = (retrying || readFailed) && progress !== undefined
        && !shouldWithholdCachedProgress(progressQuery.error)
        && blockedWrite === undefined;
    const confirmed = !retrying && !showFailure && progress !== undefined;
    const mutationPending = startMutation.isPending || completeMutation.isPending;
    const actionDisabled = mutationPending || progressQuery.fetchStatus !== 'idle';

    let headingText = 'جار تحميل الحالة…';
    if (retrying) {
        headingText = 'جار إعادة تحميل حالة التقدم…';
    } else if (showFailure) {
        headingText = lastKnown ? 'تعذر تحديث حالة التقدم' : 'تعذر تحميل حالة التقدم';
    } else if (confirmed) {
        headingText = progressLabel(progress);
    }

    return (
        <Surface className="learner-lesson__progress">
            <div className="foundation-stack">
                <div>
                    <p className="foundation-page__eyebrow">تقدم الدرس</p>
                    <h2 className="foundation-card__title" tabIndex={-1} ref={heading}>
                        {headingText}
                    </h2>
                    <span role="status" className="sr-only">
                        {retrying ? headingText : ''}
                    </span>
                    {lastKnown && <p>آخر حالة معروفة: {progressLabel(progress)}</p>}
                </div>

                {(showFailure || retrying) && (
                    <ProgressFailure
                        error={retry ? retry.error : progressQuery.error ?? blockedWrite}
                        retry={() => { void retryProgress(); }}
                        retryPending={retrying}
                        retryButton={retryButton}
                    />
                )}

                {startMutation.isError && !shouldWithholdCachedProgress(startMutation.error) && (
                    <ProgressFailure error={startMutation.error} />
                )}
                {completeMutation.isError && !shouldWithholdCachedProgress(completeMutation.error) && (
                    <ProgressFailure error={completeMutation.error} />
                )}

                {confirmed && progress === null && (
                    <Button disabled={actionDisabled} onClick={() => startMutation.mutate()}>
                        {startMutation.isPending ? 'جار بدء الدرس…' : 'ابدأ الدرس'}
                    </Button>
                )}
                {confirmed && progress?.status === 'in_progress' && (
                    <Button disabled={actionDisabled} onClick={() => completeMutation.mutate()}>
                        {completeMutation.isPending ? 'جار إكمال الدرس…' : 'إكمال الدرس'}
                    </Button>
                )}
                {confirmed && progress?.status === 'completed' && (
                    <Feedback tone="success">
                        تم تسجيل إكمال النسخة المنشورة الحالية من الدرس.
                    </Feedback>
                )}
            </div>
        </Surface>
    );
}

export function LessonPage() {
    const {
        lessonId,
    } = useParams<{
        lessonId: string;
    }>();

    if (!lessonId) {
        return (
            <Feedback tone="danger">
                معرّف الدرس غير صالح.
            </Feedback>
        );
    }

    return <PublishedLessonPage lessonId={lessonId} />;
}

function PublishedLessonPage({ lessonId }: { lessonId: string }) {
    const lessonQuery = useQuery({
        queryKey: lessonQueryKey(lessonId),
        queryFn: () =>
            fetchLesson(lessonId),
    });

    if (lessonQuery.isPending) {
        return (
            <section
                className="foundation-page"
                aria-busy="true"
                aria-label="جار تحميل الدرس"
            >
                <Surface className="learner-read-loading">
                    جار تحميل الدرس…
                </Surface>
            </section>
        );
    }

    if (lessonQuery.isError) {
        const apiError =
            lessonQuery.error
                instanceof EduCoreApiError
                ? lessonQuery.error
                : null;

        return (
            <section className="foundation-page">
                <Feedback tone="danger">
                    <div className="learner-read-error">
                        <div>
                            <strong>
                                تعذر تحميل الدرس.
                            </strong>

                            <p>
                                أعد المحاولة لاسترجاع النسخة المنشورة.
                            </p>

                            {apiError?.requestId ? (
                                <p className="learner-read-request-id">
                                    رقم الطلب: {apiError.requestId}
                                </p>
                            ) : null}
                        </div>

                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                                void lessonQuery.refetch();
                            }}
                        >
                            إعادة المحاولة
                        </Button>
                    </div>
                </Feedback>
            </section>
        );
    }

    const lesson = lessonQuery.data;
    const hasPractice = lesson.practice_activities.length > 0;

    return (
        <section
            className="foundation-page learner-lesson"
            aria-labelledby="lesson-title"
        >
            <div className="foundation-page__heading">
                <Link
                    className="foundation-link learner-back-link"
                    to={
                        `/portal/student/curriculum/${lesson.curriculum_version_id}`
                    }
                >
                    العودة إلى المنهج
                </Link>

                <p className="foundation-page__eyebrow">
                    درس
                </p>

                <h1
                    className="foundation-page__title"
                    id="lesson-title"
                >
                    {lesson.title}
                </h1>

                {lesson.description ? (
                    <p className="foundation-page__description">
                        {lesson.description}
                    </p>
                ) : null}
            </div>

            <LessonProgressPanel
                key={JSON.stringify([lessonId, lesson.published_revision.id])}
                lessonId={lessonId}
                revisionId={lesson.published_revision.id}
            />

            {hasPractice && (
                <p className="foundation-page__description">
                    بعد قراءة الدرس، يمكنك التدرب على ما تعلمته من خلال الأنشطة الموجودة بالأسفل.
                </p>
            )}

            <Surface
                className="learner-lesson__content"
                elevated
            >
                <LessonArticle
                    version={lesson.published_revision.content_schema_version}
                    payload={lesson.published_revision.content_payload}
                />
            </Surface>

            <Surface className="learner-lesson__practice">
                {hasPractice ? (
                    <div className="foundation-stack">
                        <h2 className="foundation-card__title">
                            ممارسة مرتبطة بالدرس
                        </h2>

                        <p className="foundation-card__text">
                            اختر نشاطًا تدريبيًا لبدء ممارسة مرتبطة بهذا الدرس.
                        </p>

                        <ul className="learner-practice-list">
                            {lesson.practice_activities.map(
                                (activity) => (
                                    <li
                                        key={activity.id}
                                    >
                                        <Link
                                            className="learner-practice-item learner-practice-item--link"
                                            to={`/portal/student/practice/${activity.id}`}
                                        >
                                            <strong>
                                                {activity.name}
                                            </strong>

                                            {activity.description ? (
                                                <span>
                                                    {activity.description}
                                                </span>
                                            ) : null}

                                            <span className="learner-practice-item__action">
                                                فتح الممارسة
                                            </span>
                                        </Link>
                                    </li>
                                ),
                            )}
                        </ul>
                    </div>
                ) : (
                    <p className="foundation-card__text">
                        لا توجد أنشطة تدريبية متاحة لهذا الدرس حاليًا.
                    </p>
                )}
            </Surface>
        </section>
    );
}
