import {
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import {
    useQuery,
    useQueryClient,
} from '@tanstack/react-query';

import {
    Button,
    Feedback,
} from '../ui';

import {
    fetchTeacherAssignments,
    fetchTeacherCurricula,
    fetchTeacherCurriculumVersions,
    teacherAssignmentsKey,
    teacherCurriculaKey,
    teacherCurriculumVersionsKey,
} from './api';

import type {
    TeacherCurriculum,
    TeacherCurriculumVersion,
    CurriculumVersionStatus,
    TeacherSubjectAssignment,
} from './types';

export interface TeacherContext {
    assignmentId: string;
    curriculumId: string;
    curriculumVersionId: string;
    versionStatus: CurriculumVersionStatus;
}

interface TeacherContextSelectorProps {
    authenticatedUserId: string;
    assignmentId: string | null;
    curriculumId: string | null;
    curriculumVersionId: string | null;
    navigationKey?: string;
    onContextResolved: (
        context: TeacherContext,
    ) => void;
    onContextCleared?: () => void;
    onContextUnavailable: () => void;
    onBeforeContextChange?: () => boolean;
}

interface VersionPrefillIntent {
    boundary: string;
    assignmentId: string;
    curriculumId: string;
    versionId?: string | null;
}

function isVersionList(value: unknown): value is TeacherCurriculumVersion[] {
    return Array.isArray(value) && value.every((version) =>
        version
        && typeof version.id === 'string' && version.id.trim() !== ''
        && typeof version.curriculum_id === 'string' && version.curriculum_id.trim() !== ''
        && Number.isInteger(version.version_number) && version.version_number > 0
        && typeof version.label === 'string'
        && ['draft', 'published', 'retired'].includes(version.status));
}

function eligibleVersionId(versions: TeacherCurriculumVersion[], curriculumId: string): string | null {
    const [version] = versions;
    return versions.length === 1
        && version.curriculum_id === curriculumId
        && (version.status === 'draft' || version.status === 'published')
        ? version.id
        : null;
}

function isUnavailable(error: unknown): boolean {
    return typeof error === 'object'
        && error !== null
        && 'status' in error
        && (
            error.status === 403
            || error.status === 404
        );
}

function versionLabel(
    version: TeacherCurriculumVersion,
): string {
    return (
        'الإصدار '
        + version.version_number
        + ' — '
        + version.label
    );
}

export function TeacherContextSelector({
    assignmentId,
    authenticatedUserId,
    curriculumId,
    curriculumVersionId,
    navigationKey,
    onContextResolved,
    onContextCleared,
    onContextUnavailable,
    onBeforeContextChange,
}: TeacherContextSelectorProps) {
    const queryClient = useQueryClient();
    const versionSelectId = useId();
    const prefillIntent = useRef<VersionPrefillIntent | null>(null);
    const routeContext = {
        assignmentId,
        curriculumId,
        curriculumVersionId,
    };
    const routeKey = [
        assignmentId ?? '',
        curriculumId ?? '',
        curriculumVersionId ?? '',
    ].join(':');
    const prefillBoundary = JSON.stringify([authenticatedUserId, navigationKey, routeKey]);
    const previousRouteKey = useRef(routeKey);
    const lastResolvedContext = useRef<string | null>(
        null,
    );
    const [selection, setSelection] = useState(
        routeContext,
    );
    const routeUpdatePending =
        previousRouteKey.current !== routeKey;
    const currentSelection = routeUpdatePending
        ? routeContext
        : selection;

    useLayoutEffect(() => () => {
        prefillIntent.current = null;
    }, [prefillBoundary]);

    useEffect(() => {
        if (previousRouteKey.current === routeKey) {
            return;
        }

        previousRouteKey.current = routeKey;
        lastResolvedContext.current = null;
        setSelection(routeContext);
    }, [
        routeContext,
        routeKey,
    ]);

    const assignmentsQuery = useQuery({
        queryKey:
            teacherAssignmentsKey(
                authenticatedUserId,
            ),
        queryFn: ({
            signal,
        }) => fetchTeacherAssignments(signal),
    });

    const selectedAssignment =
        assignmentsQuery.data?.find(
            (item) =>
                item.id
                === currentSelection.assignmentId,
        ) ?? null;
    const activeAssignment =
        selectedAssignment?.status === 'active'
        && selectedAssignment.subject.status === 'active'
            ? selectedAssignment
            : null;

    const curriculaQuery = useQuery({
        queryKey:
            teacherCurriculaKey(
                authenticatedUserId,
                currentSelection.assignmentId ?? '',
            ),
        queryFn: ({
            signal,
        }) =>
            fetchTeacherCurricula(
                currentSelection.assignmentId!,
                signal,
            ),
        enabled:
            currentSelection.assignmentId !== null
            && activeAssignment !== null,
    });

    const selectedCurriculum =
        curriculaQuery.data?.find(
            (item) =>
                item.id
                === currentSelection.curriculumId
                && item.teacher_subject_assignment_id
                === activeAssignment?.id,
        ) ?? null;

    const versionsKey = teacherCurriculumVersionsKey(
        authenticatedUserId,
        currentSelection.assignmentId ?? '',
        currentSelection.curriculumId ?? '',
    );
    const versionsQuery = useQuery({
        queryKey: versionsKey,
        queryFn: ({
            signal,
        }) => {
            const assignment = currentSelection.assignmentId!;
            const curriculum = currentSelection.curriculumId!;
            // The request must begin under this exact selection intent. A cached
            // response or a request that began before A → B → A cannot qualify.
            const intent = prefillIntent.current;
            const ownedIntent = intent?.boundary === prefillBoundary
                && intent.assignmentId === assignment && intent.curriculumId === curriculum
                ? intent
                : null;
            function recordVersion(versionId: string | null) {
                if (!ownedIntent || signal.aborted || prefillIntent.current !== ownedIntent) {
                    return;
                }
                ownedIntent.versionId = ownedIntent.versionId === undefined || ownedIntent.versionId === versionId
                    ? versionId
                    : null;
            }
            return fetchTeacherCurriculumVersions(assignment, curriculum, signal).then((versions) => {
                if (!isVersionList(versions)) {
                    recordVersion(null);
                    throw new Error('Invalid curriculum versions response');
                }
                recordVersion(eligibleVersionId(versions, curriculum));
                return versions;
            }, (error: unknown) => {
                recordVersion(null);
                throw error;
            });
        },
        enabled:
            currentSelection.assignmentId !== null
            && currentSelection.curriculumId !== null
            && activeAssignment !== null
            && selectedCurriculum !== null,
    });

    const selectedVersion =
        versionsQuery.data?.find(
            (item) =>
                item.id
                === currentSelection.curriculumVersionId
                && item.curriculum_id
                === selectedCurriculum?.id,
        ) ?? null;

    const hasScopedRoute =
        assignmentId !== null
        && curriculumId !== null
        && curriculumVersionId !== null;
    const queryUnavailable = [
        assignmentsQuery.error,
        curriculaQuery.error,
        versionsQuery.error,
    ].some(isUnavailable);
    const invalidAssignment =
        assignmentsQuery.isSuccess
        && currentSelection.assignmentId !== null
        && activeAssignment === null;
    const invalidCurriculum =
        activeAssignment !== null
        && curriculaQuery.isSuccess
        && currentSelection.curriculumId !== null
        && selectedCurriculum === null;
    const invalidVersion =
        selectedCurriculum !== null
        && versionsQuery.isSuccess
        && currentSelection.curriculumVersionId !== null
        && selectedVersion === null;

    const intent = prefillIntent.current;
    const prefilledVersionId = !routeUpdatePending && !queryUnavailable
        && assignmentsQuery.isSuccess && curriculaQuery.isSuccess && versionsQuery.isSuccess
        && !versionsQuery.isFetching && currentSelection.curriculumVersionId === null
        && intent?.boundary === prefillBoundary
        && intent.assignmentId === activeAssignment?.id
        && intent.curriculumId === selectedCurriculum?.id
        && intent.versionId && intent.versionId === eligibleVersionId(versionsQuery.data, intent.curriculumId)
        ? intent.versionId
        : null;

    useEffect(() => {
        if (hasScopedRoute && queryUnavailable) {
            onContextUnavailable();
        }
    }, [
        hasScopedRoute,
        onContextUnavailable,
        queryUnavailable,
    ]);

    useEffect(() => {
        if (
            hasScopedRoute
            && (
                invalidAssignment
                || invalidCurriculum
                || invalidVersion
            )
        ) {
            onContextUnavailable();
        }
    }, [
        hasScopedRoute,
        invalidAssignment,
        invalidCurriculum,
        invalidVersion,
        onContextUnavailable,
    ]);

    useEffect(() => {
        if (
            !activeAssignment
            || !selectedCurriculum
            || !selectedVersion
        ) {
            lastResolvedContext.current = null;

            return;
        }

        const context = {
            assignmentId: activeAssignment.id,
            curriculumId: selectedCurriculum.id,
            curriculumVersionId: selectedVersion.id,
            versionStatus: selectedVersion.status,
        };
        const contextKey = [
            context.assignmentId,
            context.curriculumId,
            context.curriculumVersionId,
            context.versionStatus,
        ].join(':');

        if (lastResolvedContext.current === contextKey) {
            return;
        }

        lastResolvedContext.current = contextKey;
        onContextResolved(context);
    }, [
        activeAssignment,
        onContextResolved,
        selectedCurriculum,
        selectedVersion,
    ]);

    function cancelDependentQueries() {
        if (currentSelection.curriculumId !== null) {
            void queryClient.cancelQueries({
                queryKey:
                    teacherCurriculumVersionsKey(
                        authenticatedUserId,
                        currentSelection.assignmentId ?? '',
                        currentSelection.curriculumId,
                    ),
            });
        }

        if (currentSelection.assignmentId !== null) {
            void queryClient.cancelQueries({
                queryKey:
                    teacherCurriculaKey(
                        authenticatedUserId,
                        currentSelection.assignmentId,
                    ),
            });
        }
    }

    function selectAssignment(
        nextAssignmentId: string | null,
    ) {
        if (onBeforeContextChange?.() === false) {
            return;
        }

        prefillIntent.current = null;
        cancelDependentQueries();
        lastResolvedContext.current = null;
        onContextCleared?.();
        setSelection({
            assignmentId: nextAssignmentId,
            curriculumId: null,
            curriculumVersionId: null,
        });
    }

    function selectCurriculum(
        nextCurriculumId: string | null,
    ) {
        if (nextCurriculumId === currentSelection.curriculumId || onBeforeContextChange?.() === false) {
            return;
        }

        if (currentSelection.curriculumId !== null) {
            void queryClient.cancelQueries({
                queryKey:
                    teacherCurriculumVersionsKey(
                        authenticatedUserId,
                        currentSelection.assignmentId ?? '',
                        currentSelection.curriculumId,
                    ),
            });
        }

        prefillIntent.current = activeAssignment && nextCurriculumId !== null
            && curriculaQuery.isSuccess && curriculaQuery.data.some((curriculum) =>
                curriculum.id === nextCurriculumId
                && curriculum.teacher_subject_assignment_id === activeAssignment.id)
            ? { boundary: prefillBoundary, assignmentId: activeAssignment.id, curriculumId: nextCurriculumId }
            : null;
        lastResolvedContext.current = null;
        onContextCleared?.();
        setSelection((current) => ({
            ...current,
            curriculumId: nextCurriculumId,
            curriculumVersionId: null,
        }));
    }

    function selectVersion(
        nextVersionId: string | null,
    ) {
        if (onBeforeContextChange?.() === false) {
            return;
        }

        prefillIntent.current = null;
        lastResolvedContext.current = null;
        onContextCleared?.();
        setSelection((current) => ({
            ...current,
            curriculumVersionId: nextVersionId,
        }));
    }

    function openPrefilledContext() {
        if (!prefilledVersionId || !intent || prefillIntent.current !== intent) {
            return;
        }

        const current = queryClient.getQueryState<TeacherCurriculumVersion[]>(versionsKey);
        const assignments = queryClient.getQueryState<TeacherSubjectAssignment[]>(
            teacherAssignmentsKey(authenticatedUserId),
        );
        const curricula = queryClient.getQueryState<TeacherCurriculum[]>(
            teacherCurriculaKey(authenticatedUserId, intent.assignmentId),
        );
        if (assignments?.status === 'success'
            && assignments.data?.some((assignment) => assignment.id === intent.assignmentId
                && assignment.status === 'active' && assignment.subject.status === 'active')
            && curricula?.status === 'success'
            && curricula.data?.some((curriculum) => curriculum.id === intent.curriculumId
                && curriculum.teacher_subject_assignment_id === intent.assignmentId)
            && current?.status === 'success' && current.fetchStatus === 'idle'
            && current.data
            && intent.versionId === prefilledVersionId
            && eligibleVersionId(current.data, intent.curriculumId) === prefilledVersionId) {
            selectVersion(prefilledVersionId);
        }
    }

    if (assignmentsQuery.isPending) {
        return (
            <Feedback>
                جار تحميل تعيينات المادة…
            </Feedback>
        );
    }

    if (assignmentsQuery.isError) {
        return (
            <Feedback tone="danger">
                تعذر تحميل تعيينات المادة.
            </Feedback>
        );
    }

    const activeAssignments =
        assignmentsQuery.data.filter(
            (item) =>
                item.status === 'active'
                && item.subject.status === 'active',
        );
    const inactiveAssignments =
        assignmentsQuery.data.filter(
            (item) =>
                item.status !== 'active'
                || item.subject.status !== 'active',
        );

    if (activeAssignments.length === 0) {
        return (
            <Feedback>
                لا توجد تعيينات مادة نشطة متاحة للتأليف.
            </Feedback>
        );
    }

    const scopedContextInvalid = hasScopedRoute
        && (queryUnavailable || invalidAssignment || invalidCurriculum || invalidVersion);
    const assignmentHint = !scopedContextInvalid && currentSelection.assignmentId === null
        ? 'اختر تعيين المادة أولًا.'
        : undefined;
    const curriculumEmpty = activeAssignment !== null
        && curriculaQuery.isSuccess && curriculaQuery.data.length === 0;
    const versionsEmpty = selectedCurriculum !== null
        && versionsQuery.isSuccess && versionsQuery.data.length === 0;
    const curriculumHint = !scopedContextInvalid && activeAssignment !== null
        ? curriculaQuery.isPending
            ? 'جار تحميل المناهج…'
            : curriculaQuery.isSuccess && !curriculumEmpty && currentSelection.curriculumId === null
                ? 'يحدد المنهج الإصدارات المتاحة.'
                : undefined
        : undefined;
    const versionHint = !scopedContextInvalid && selectedCurriculum !== null
        ? versionsQuery.isPending
            ? 'جار تحميل إصدارات المنهج…'
            : versionsQuery.isSuccess && !versionsEmpty && currentSelection.curriculumVersionId === null
                && !prefilledVersionId
                ? 'يحدد إصدار المنهج أدوات التأليف المتاحة.'
                : undefined
        : undefined;

    return (
        <fieldset
            className="teacher-context-selector"
            dir="rtl"
        >
            <legend className="teacher-context-selector__legend">
                سياق التأليف
            </legend>

            <label className="teacher-context-selector__field">
                <span className="teacher-context-selector__label">
                    تعيين المادة
                </span>
                <select
                    aria-label="تعيين المادة"
                    aria-describedby={assignmentHint ? 'teacher-assignment-hint' : undefined}
                    dir="rtl"
                    value={
                        currentSelection.assignmentId ?? ''
                    }
                    onChange={(event) => {
                        selectAssignment(
                            event.target.value || null,
                        );
                    }}
                >
                    <option dir="auto" value="">
                        اختر المادة
                    </option>
                    {activeAssignments.map(
                        (
                            assignment: TeacherSubjectAssignment,
                        ) => (
                            <option
                                key={assignment.id}
                                dir="auto"
                                value={assignment.id}
                            >
                                {assignment.subject.name}
                            </option>
                        ),
                    )}
                    {inactiveAssignments.length > 0 ? (
                        <optgroup label="تعيينات غير نشطة">
                            {inactiveAssignments.map(
                                (assignment) => (
                                    <option
                                        disabled
                                        dir="auto"
                                        key={assignment.id}
                                        value={assignment.id}
                                    >
                                        {assignment.subject.name}
                                    </option>
                                ),
                            )}
                        </optgroup>
                    ) : null}
                </select>
                <small
                    className="teacher-context-selector__hint"
                    id="teacher-assignment-hint"
                >
                    {assignmentHint}
                </small>
            </label>

            <label className="teacher-context-selector__field">
                <span className="teacher-context-selector__label">
                    المنهج
                </span>
                <select
                    aria-label="المنهج"
                    aria-describedby={curriculaQuery.isError || curriculumEmpty
                        ? 'teacher-curriculum-feedback'
                        : curriculumHint ? 'teacher-curriculum-hint' : undefined}
                    dir="rtl"
                    value={
                        currentSelection.curriculumId ?? ''
                    }
                    disabled={
                        activeAssignment === null
                        || curriculaQuery.isPending
                        || curriculaQuery.isError
                        || curriculaQuery.data?.length === 0
                    }
                    onChange={(event) => {
                        selectCurriculum(
                            event.target.value || null,
                        );
                    }}
                >
                    <option dir="auto" value="">
                        اختر المنهج
                    </option>
                    {curriculaQuery.data?.map(
                        (
                            curriculum: TeacherCurriculum,
                        ) => (
                            <option
                                key={curriculum.id}
                                dir="auto"
                                value={curriculum.id}
                            >
                                {curriculum.name}
                            </option>
                        ),
                    )}
                </select>
                <small
                    aria-live="polite"
                    className="teacher-context-selector__hint"
                    id="teacher-curriculum-hint"
                >
                    {curriculumHint}
                </small>
            </label>

            <div className="teacher-context-selector__field">
                <label className="teacher-context-selector__label" htmlFor={versionSelectId}>
                    إصدار المنهج
                </label>
                <select
                    id={versionSelectId}
                    aria-label="إصدار المنهج"
                    aria-describedby={versionsQuery.isError || versionsEmpty
                        ? 'teacher-version-feedback'
                        : versionHint ? 'teacher-version-hint' : undefined}
                    dir="rtl"
                    value={
                        currentSelection.curriculumVersionId
                        ?? prefilledVersionId
                        ?? ''
                    }
                    disabled={
                        selectedCurriculum === null
                        || versionsQuery.isPending
                        || versionsQuery.isError
                        || versionsQuery.data?.length === 0
                    }
                    onChange={(event) => {
                        selectVersion(
                            event.target.value || null,
                        );
                    }}
                >
                    <option dir="auto" value="">
                        اختر إصدار المنهج
                    </option>
                    {versionsQuery.data?.map(
                        (version) => (
                            <option
                                key={version.id}
                                dir="auto"
                                value={version.id}
                            >
                                {versionLabel(version)}
                            </option>
                        ),
                    )}
                </select>
                <small
                    aria-live="polite"
                    className="teacher-context-selector__hint"
                    id="teacher-version-hint"
                >
                    {versionHint}
                </small>
                {prefilledVersionId ? (
                    <Button type="button" variant="secondary" onClick={openPrefilledContext}>
                        فتح سياق التأليف
                    </Button>
                ) : null}
            </div>

            {curriculumEmpty ? (
                <Feedback id="teacher-curriculum-feedback">
                    لا توجد مناهج متاحة لهذا التعيين.
                </Feedback>
            ) : null}

            {versionsEmpty ? (
                <Feedback id="teacher-version-feedback">
                    لا توجد إصدارات متاحة لهذا المنهج.
                </Feedback>
            ) : null}

            {curriculaQuery.isError ? (
                <Feedback id="teacher-curriculum-feedback" tone="danger">
                    تعذر تحميل المناهج.
                </Feedback>
            ) : null}

            {versionsQuery.isError ? (
                <Feedback id="teacher-version-feedback" tone="danger">
                    تعذر تحميل إصدارات المنهج.
                </Feedback>
            ) : null}
        </fieldset>
    );
}
