import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { EduCoreApiError } from '../api/errors';
import { LessonArticle } from '../lesson/LessonArticle';
import { Button } from '../ui';
import {
    fetchTeacherCurriculumVersions,
    fetchTeacherLessonRevisions,
    teacherLessonRevisionsKey,
    updateTeacherLessonRevision,
} from './api';
import type { TeacherContext } from './TeacherContextSelector';
import { sameParagraphs, sameRevision, stableParagraph, studioContent, studioState } from './teacherStudioContent';
import type { TeacherLesson, TeacherLessonRevision } from './types';
import './teacher-studio.css';

type StudioMode = 'author' | 'focus' | 'preview';
type Panel = 'outline' | 'library';

interface TeacherStudioProps {
    authenticatedUserId: string;
    context: TeacherContext;
    lessons: TeacherLesson[];
    subjectLabel?: string;
    curriculumLabel?: string;
    versionLabel?: string;
    onClose: () => void;
    onDirtyChange: (dirty: boolean) => void;
    onContextUnavailable: () => void;
    onLifecycleConflict: () => Promise<void>;
}

type SaveState = 'idle' | 'busy' | 'saved' | 'failed' | 'openFailed' | 'stale' | 'uncertain';
const saveMessages: Record<SaveState, string> = {
    idle: '',
    busy: 'جارٍ التحقق من المسودة…',
    saved: 'تم حفظ المسودة والتحقق منها.',
    failed: 'تعذّر حفظ المسودة. بقيت تعديلاتك ويمكنك المحاولة مجدداً.',
    openFailed: 'تعذّر فتح النسخة المحددة. أعد تحميل النسخ وحاول مجدداً.',
    stale: 'تغيّرت المسودة على الخادم. بقيت تعديلاتك هنا. راجع النسخة المحفوظة قبل فتحها مجدداً.',
    uncertain: 'تعذّر تأكيد نتيجة الحفظ. بقيت تعديلاتك هنا. تحقّق من الخادم قبل إعادة المحاولة.',
};
const number = new Intl.NumberFormat('ar');
const versionStates = {
    draft: 'مسودة',
    published: 'منشور',
    retired: 'متقاعد',
} satisfies Record<TeacherContext['versionStatus'], string>;

const modes = [
    ['author', 'التأليف'],
    ['focus', 'وضع التركيز'],
    ['preview', 'معاينة الطالب'],
] as const;

const panels = [
    ['outline', 'هيكل الدرس'],
    ['library', 'مكتبة المكوّنات'],
] as const;

const futureComponents = [
    ['▧', 'صورة'],
    ['⌇', 'ملف مرفق'],
    ['▷', 'فيديو'],
    ['∑', 'معادلة رياضية'],
    ['▥', 'رسم تخطيطي'],
    ['◇', 'نشاط تفاعلي'],
] as const;

export function TeacherStudio({
    authenticatedUserId,
    context,
    lessons,
    subjectLabel,
    curriculumLabel,
    versionLabel,
    onClose,
    onDirtyChange,
    onContextUnavailable,
    onLifecycleConflict,
}: TeacherStudioProps) {
    const id = useId();
    const [mode, setMode] = useState<StudioMode>('author');
    const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
    const [desktopPanels, setDesktopPanels] = useState<Record<Panel, boolean>>({
        outline: true,
        library: true,
    });
    const [mobilePanel, setMobilePanel] = useState<Panel | null>(null);
    const [lessonId, setLessonId] = useState('');
    const [revisionId, setRevisionId] = useState('');
    const [opened, setOpened] = useState<TeacherLessonRevision | null>(null);
    const [blocks, setBlocks] = useState<{ id: number; value: string }[]>([]);
    const [status, setStatus] = useState<SaveState>('idle');
    const [serverCopy, setServerCopy] = useState<string[] | null>(null);
    const [uncertainAttempt, setUncertainAttempt] = useState<string[] | null>(null);
    const busy = useRef(false);
    const scope = useRef<AbortController | null>(null);
    const nextBlock = useRef(0);
    const activeBlock = useRef<number | null>(null);
    const blockLabels = useRef<Array<HTMLHeadingElement | null>>([]);
    const heading = useRef<HTMLHeadingElement>(null);
    const mobileTriggers = useRef<Partial<Record<Panel, HTMLButtonElement | null>>>({});
    const queryClient = useQueryClient();
    const { assignmentId, curriculumId, curriculumVersionId, versionStatus } = context;
    const lesson = lessons.find((item) => item.id === lessonId && item.curriculum_version_id === curriculumVersionId);
    const queryKey = teacherLessonRevisionsKey(authenticatedUserId, assignmentId, curriculumId, curriculumVersionId, lessonId);
    const revisions = useQuery({
        queryKey,
        queryFn: ({ signal }) => fetchTeacherLessonRevisions(assignmentId, curriculumId, curriculumVersionId, lessonId, signal),
        enabled: Boolean(lesson),
        retry: false,
    });
    const values = blocks.map(({ value }) => value);
    const original = opened ? studioContent(opened) : null;
    const dirty = original !== null && !sameParagraphs(values, original.paragraphs);
    const editable = Boolean(lesson && opened && versionStatus === 'draft'
        && opened.released_at === null && original?.canonical && studioState(opened));
    const pending = status === 'busy';
    const canSave = editable && revisionId === opened?.id && dirty && values.length > 0 && values.every(stableParagraph)
        && !pending && status !== 'stale' && status !== 'uncertain';

    useEffect(() => {
        heading.current?.focus();
        const controller = new AbortController();
        scope.current = controller;
        return () => controller.abort();
    }, []);

    useEffect(() => {
        onDirtyChange(dirty || pending);
        return () => onDirtyChange(false);
    }, [dirty, pending, onDirtyChange]);

    useEffect(() => {
        const error = revisions.error;
        if (error instanceof EduCoreApiError && [401, 403, 404].includes(error.status ?? 0)) {
            onContextUnavailable();
        }
    }, [revisions.error, onContextUnavailable]);

    useEffect(() => {
        if (activeBlock.current !== null) {
            blockLabels.current[activeBlock.current]?.focus();
            activeBlock.current = null;
        }
    }, [blocks]);

    function moveBlock(position: number, step: number) {
        const to = position + step;
        if (!editable || pending || to < 0 || to >= blocks.length) return;
        const next = [...blocks];
        const [block] = next.splice(position, 1);
        next.splice(to, 0, block);
        activeBlock.current = block.id;
        setBlocks(next);
    }

    function addBlock() {
        const block = { id: nextBlock.current++, value: '' };
        activeBlock.current = block.id;
        setBlocks([...blocks, block]);
    }

    function discardAllowed() {
        return !busy.current && (!dirty || window.confirm('هل تريد تجاهل تعديلات المسودة غير المحفوظة؟'));
    }

    function selectLesson(value: string) {
        if (!discardAllowed()) return;
        setLessonId(value);
        setMode('author');
        setRevisionId('');
        setOpened(null);
        setBlocks([]);
        setStatus('idle');
        setServerCopy(null);
        setUncertainAttempt(null);
    }

    function matchingRevision(list: TeacherLessonRevision[], target: string) {
        return list.find((item) => item.id === target && item.lesson_id === lessonId
            && item.curriculum_version_id === curriculumVersionId);
    }

    async function readRevisions(signal: AbortSignal) {
        await queryClient.cancelQueries({ queryKey, exact: true });
        const list = await fetchTeacherLessonRevisions(assignmentId, curriculumId, curriculumVersionId, lessonId, signal);
        if (!signal.aborted) queryClient.setQueryData(queryKey, list);
        return list;
    }

    function handleUnavailable(error: unknown) {
        if (error instanceof EduCoreApiError && [401, 403, 404].includes(error.status ?? 0)) {
            onContextUnavailable();
            return true;
        }
        return false;
    }

    async function openRevision() {
        const signal = scope.current?.signal;
        if (!lesson || !revisionId || !signal || !discardAllowed()) return;
        busy.current = true;
        setStatus('busy');
        try {
            const revision = matchingRevision(await readRevisions(signal), revisionId);
            if (signal.aborted) return;
            if (!revision) {
                setStatus('openFailed');
                return;
            }
            setOpened(revision);
            setBlocks(studioContent(revision).paragraphs.map((value) => ({ id: nextBlock.current++, value })));
            setServerCopy(null);
            setUncertainAttempt(null);
            setStatus('idle');
        } catch (error) {
            if (!signal.aborted && !handleUnavailable(error)) setStatus('openFailed');
        } finally {
            busy.current = false;
        }
    }

    function matchesSaved(revision: TeacherLessonRevision, baseline: TeacherLessonRevision, candidate: string[]) {
        const content = studioContent(revision);
        return sameRevision(revision, baseline) && studioState(revision) !== null
            && content.canonical && sameParagraphs(content.paragraphs, candidate);
    }

    async function saveDraft() {
        const signal = scope.current?.signal;
        const state = opened && studioState(opened);
        if (busy.current || !canSave || !opened || !state || !signal) return;
        busy.current = true;
        setStatus('busy');
        let attempted = false;
        try {
            const versions = await fetchTeacherCurriculumVersions(assignmentId, curriculumId, signal);
            const current = matchingRevision(await readRevisions(signal), opened.id);
            if (signal.aborted) return;
            if (!versions.some((version) => version.id === curriculumVersionId
                && version.curriculum_id === curriculumId && version.status === 'draft')
                || !current || !matchesSaved(current, opened, studioContent(opened).paragraphs)
                || studioState(current) !== state) {
                setServerCopy(current ? studioContent(current).paragraphs : null);
                setStatus('stale');
                return;
            }
            attempted = true;
            const response = await updateTeacherLessonRevision(assignmentId, curriculumId, curriculumVersionId, lessonId, opened.id, {
                revision_number: opened.revision_number,
                primary_topic_id: opened.primary_topic_id,
                content_schema_version: 1,
                content_payload: { blocks: values.map((value) => ({ type: 'text', value })) },
                expected_revision_state: state,
            });
            if (signal.aborted) return;
            const stored = matchingRevision(await readRevisions(signal), opened.id);
            if (signal.aborted) return;
            if (!stored || !matchesSaved(response, opened, values) || !matchesSaved(stored, opened, values)
                || studioState(response) !== studioState(stored)) {
                setUncertainAttempt(values);
                setStatus('uncertain');
                return;
            }
            setOpened(stored);
            setStatus('saved');
        } catch (error) {
            if (signal.aborted || handleUnavailable(error)) return;
            const httpStatus = error instanceof EduCoreApiError ? error.status : null;
            if (httpStatus === 409) {
                setStatus('stale');
                void onLifecycleConflict().catch(() => undefined);
            } else if (attempted && httpStatus !== 422) {
                setUncertainAttempt(values);
                setStatus('uncertain');
            } else {
                setStatus('failed');
            }
        } finally {
            busy.current = false;
        }
    }

    async function checkServer() {
        const signal = scope.current?.signal;
        if (!signal || !opened || busy.current) return;
        const previous = status;
        busy.current = true;
        setStatus('busy');
        try {
            const stored = matchingRevision(await readRevisions(signal), opened.id);
            if (signal.aborted) return;
            setServerCopy(stored ? studioContent(stored).paragraphs : null);
            if (previous === 'uncertain' && stored && uncertainAttempt && matchesSaved(stored, opened, uncertainAttempt)) {
                setOpened(stored);
                setStatus('saved');
            } else if (previous === 'uncertain' && stored && sameRevision(stored, opened)
                && studioState(stored) === studioState(opened)) {
                setStatus('failed');
            } else {
                setStatus('stale');
            }
        } catch (error) {
            if (!signal.aborted && !handleUnavailable(error)) setStatus(previous);
        } finally {
            busy.current = false;
        }
    }

    function closeMobilePanel(event: KeyboardEvent<HTMLElement>) {
        if (event.key !== 'Escape' || mobilePanel === null) return;
        event.preventDefault();
        event.stopPropagation();
        mobileTriggers.current[mobilePanel]?.focus();
        setMobilePanel(null);
    }

    const saveMessage = status !== 'idle' && !(status === 'saved' && dirty) ? saveMessages[status]
        : dirty ? 'تعديلات غير محفوظة' : opened ? 'النسخة المحفوظة' : 'اختر درساً ونسخة لفتحها';

    return (
        <section className="teacher-studio" dir="rtl" lang="ar" aria-labelledby={id + '-heading'} onKeyDown={closeMobilePanel}>
            <header className="teacher-studio__mast">
                <div>
                    <p className="teacher-studio__eyebrow">مساحة المعلّم</p>
                    <h3 id={id + '-heading'} ref={heading} tabIndex={-1}>استوديو المعلّم</h3>
                </div>
                <Button variant="secondary" disabled={pending} onClick={() => { if (discardAllowed()) onClose(); }}>
                    العودة إلى الدروس
                </Button>
            </header>

            <div className="teacher-studio__commands">
                <div className="teacher-studio__context">
                    <ul aria-label="سياق مساحة العمل">
                        <li>{subjectLabel || 'المادة المحددة'}</li>
                        <li>{curriculumLabel || 'المنهج المحدد'}</li>
                        <li>{versionLabel || 'إصدار المنهج المحدد'} · {versionStates[context.versionStatus]}</li>
                    </ul>
                    <div role="status" aria-live="off">
                        <div aria-live="polite" aria-atomic="true">{saveMessage}</div>
                    </div>
                </div>
                <div className="teacher-studio__modes" role="group" aria-label="وضع الاستوديو">
                    {modes.map(([value, label]) => (
                        <Button
                            key={value}
                            variant="secondary"
                            aria-pressed={mode === value}
                            disabled={value === 'preview' && !opened}
                            onClick={() => { setMode(value); setMobilePanel(null); }}
                        >
                            {label}
                        </Button>
                    ))}
                </div>
            </div>

            <div className="teacher-studio__selection">
                <label>
                    الدرس
                    <select aria-label="الدرس" value={lessonId} disabled={pending} onChange={(event) => selectLesson(event.target.value)}>
                        <option value="">اختر درساً</option>
                        {lessons.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                </label>
                <label>
                    نسخة الدرس
                    <select aria-label="نسخة الدرس" value={revisionId} disabled={!lesson || pending || revisions.isPending} onChange={(event) => setRevisionId(event.target.value)}>
                        <option value="">اختر نسخة</option>
                        {(revisions.data ?? []).filter((item) =>
                            item.lesson_id === lessonId && item.curriculum_version_id === curriculumVersionId,
                        ).map((item) => (
                            <option key={item.id} value={item.id}>
                                {number.format(item.revision_number)} · {item.released_at === null ? 'مسودة' : 'صادرة'}
                            </option>
                        ))}
                    </select>
                </label>
                <Button variant="secondary" disabled={!revisionId || !lesson || pending || revisions.isError} onClick={() => void openRevision()}>
                    فتح النسخة
                </Button>
                {editable && <Button disabled={!canSave} onClick={() => void saveDraft()}>حفظ المسودة</Button>}
                {(status === 'stale' || status === 'uncertain') && opened && (
                    <Button variant="secondary" onClick={() => void checkServer()}>التحقق من النسخة على الخادم</Button>
                )}
            </div>
            {!lessons.length && <p className="teacher-studio__notice">لا توجد دروس في إصدار المنهج المحدد.</p>}
            {lesson && revisions.isSuccess && !revisions.data.some((item) =>
                item.lesson_id === lessonId && item.curriculum_version_id === curriculumVersionId,
            ) && <p className="teacher-studio__notice">لا توجد نسخ لهذا الدرس.</p>}
            {revisions.isError && (
                <div className="teacher-studio__notice">
                    تعذّر تحميل نسخ الدرس.
                    <Button variant="secondary" disabled={pending} onClick={() => void revisions.refetch()}>إعادة تحميل النسخ</Button>
                </div>
            )}
            {opened && !editable && (
                <p className="teacher-studio__notice">
                    {opened.released_at !== null ? 'النسخة صادرة وهي للقراءة فقط.'
                        : versionStatus !== 'draft' ? 'إصدار المنهج للقراءة فقط.'
                            : 'صيغة النسخة أو حالة التحقق لا تدعم التحرير الآمن. تُعرض النصوص المتاحة فقط.'}
                </p>
            )}
            {editable && values.some((value) => !stableParagraph(value)) && (
                <p className="teacher-studio__notice">اكتب نصاً لكل فقرة واحذف الفراغات أو العلامات غير المرئية من طرفيه.</p>
            )}
            {serverCopy && (status === 'stale' || status === 'uncertain') && (
                <details className="teacher-studio__notice">
                    <summary>النص المتاح في النسخة الحالية على الخادم</summary>
                    {serverCopy.map((value, index) => <p key={index}><bdi>{value}</bdi></p>)}
                </details>
            )}

            {mode === 'preview' ? (
                <div className="teacher-studio__preview">
                    <div className="teacher-studio__preview-bar">
                        <div>
                            <h4>معاينة الطالب</h4>
                            <p>{opened?.released_at
                                ? 'معاينة محلية للنسخة الصادرة · عرض خاص بالمعلّم'
                                : 'معاينة محلية للمسودة · عرض خاص بالمعلّم'}</p>
                        </div>
                        <div className="teacher-studio__modes" role="group" aria-label="حجم المعاينة">
                            <Button variant="secondary" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}>سطح المكتب</Button>
                            <Button variant="secondary" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}>الجوال</Button>
                        </div>
                    </div>
                    <div className="teacher-studio__reading" data-device={device}>
                        <header><p>{subjectLabel}</p><h4>{lesson?.title}</h4></header>
                        <div className="teacher-studio__reading-body">
                            <LessonArticle
                                version={opened?.content_schema_version}
                                payload={dirty && original?.canonical
                                    ? { blocks: values.map((value) => ({ type: 'text', value })) }
                                    : opened?.content_payload}
                            />
                        </div>
                    </div>
                </div>
            ) : (
                <>
                    {mode === 'author' ? (
                        <div className="teacher-studio__panel-tools">
                            {panels.map(([panel, label]) => (
                                <Button
                                    key={panel + '-desktop'}
                                    className="teacher-studio__desktop-toggle"
                                    variant="secondary"
                                    aria-controls={id + '-' + panel}
                                    aria-expanded={desktopPanels[panel]}
                                    onClick={() => setDesktopPanels((state) => ({ ...state, [panel]: !state[panel] }))}
                                >
                                    {label}
                                </Button>
                            ))}
                            {panels.map(([panel, label]) => (
                                <Button
                                    key={panel + '-mobile'}
                                    ref={(node) => { mobileTriggers.current[panel] = node; }}
                                    className="teacher-studio__mobile-toggle"
                                    variant="secondary"
                                    aria-controls={id + '-' + panel}
                                    aria-expanded={mobilePanel === panel}
                                    onClick={() => setMobilePanel(mobilePanel === panel ? null : panel)}
                                >
                                    {label}
                                </Button>
                            ))}
                        </div>
                    ) : null}
                    <div
                        className="teacher-studio__desk"
                        data-outline={mode === 'author' && desktopPanels.outline}
                        data-library={mode === 'author' && desktopPanels.library}
                    >
                        {mode === 'author' ? (
                            <section
                                id={id + '-outline'}
                                className="teacher-studio__panel teacher-studio__outline"
                                data-visible={desktopPanels.outline}
                                data-mobile-open={mobilePanel === 'outline'}
                                aria-label="هيكل الدرس"
                            >
                                <h4>هيكل الدرس</h4>
                                <div className="teacher-studio__title-row">{lesson?.title || 'عنوان الدرس'}</div>
                                <ol>
                                    {blocks.map((block, position) => (
                                        <li key={block.id}>
                                            <Button variant="secondary" onClick={() => {
                                                setMobilePanel(null);
                                                blockLabels.current[block.id]?.focus();
                                            }}>
                                                <span className="teacher-studio__index">{number.format(position + 1)}</span>
                                                <bdi>{block.value || 'فقرة جديدة'}</bdi>
                                            </Button>
                                        </li>
                                    ))}
                                </ol>
                            </section>
                        ) : null}

                        <article className="teacher-studio__canvas" aria-label="مساحة التأليف">
                            <div className="teacher-studio__canvas-label">محتوى الدرس <span>نص عادي</span></div>
                            <header className="teacher-studio__hero">
                                <div className="teacher-studio__hero-copy">
                                    <p>{subjectLabel}</p>
                                    <h4>{lesson?.title || 'اختر درساً للبدء'}</h4>
                                    {opened && <span>نسخة {number.format(opened.revision_number)}</span>}
                                </div>
                            </header>
                            {opened && blocks.length === 0 && <p className="teacher-studio__notice">لا يوجد نص قابل للعرض.</p>}
                            <ol className="teacher-studio__paragraphs">
                                {blocks.map((block, position) => (
                                    <li key={block.id}>
                                        <div className="teacher-studio__paragraph-head">
                                            <h5 tabIndex={-1} ref={(node) => { blockLabels.current[block.id] = node; }}>
                                                فقرة {number.format(position + 1)}
                                            </h5>
                                            {editable && <div role="group" aria-label={`ترتيب الفقرة ${number.format(position + 1)}`}>
                                                <Button variant="secondary" disabled={pending || position === 0} aria-label={`نقل الفقرة ${number.format(position + 1)} لأعلى`} onClick={() => moveBlock(position, -1)}>↑</Button>
                                                <Button variant="secondary" disabled={pending || position === blocks.length - 1} aria-label={`نقل الفقرة ${number.format(position + 1)} لأسفل`} onClick={() => moveBlock(position, 1)}>↓</Button>
                                                <Button variant="secondary" disabled={pending || blocks.length === 1} aria-label={`حذف الفقرة ${number.format(position + 1)}`} onClick={() => {
                                                    activeBlock.current = blocks[position + 1]?.id ?? blocks[position - 1]?.id ?? null;
                                                    setBlocks(blocks.filter((item) => item.id !== block.id));
                                                }}>حذف</Button>
                                            </div>}
                                        </div>
                                        {editable ? (
                                            <textarea
                                                aria-label={`نص الفقرة ${number.format(position + 1)}`}
                                                dir="auto"
                                                value={block.value}
                                                disabled={pending}
                                                onChange={(event) => {
                                                    const value = event.target.value;
                                                    setBlocks(blocks.map((item) => item.id === block.id ? { ...item, value } : item));
                                                }}
                                            />
                                        ) : <p><bdi>{block.value}</bdi></p>}
                                    </li>
                                ))}
                            </ol>
                            {editable && <Button variant="secondary" disabled={pending} onClick={addBlock}>إضافة فقرة</Button>}
                        </article>

                        {mode === 'author' ? (
                            <section
                                id={id + '-library'}
                                className="teacher-studio__panel teacher-studio__library"
                                data-visible={desktopPanels.library}
                                data-mobile-open={mobilePanel === 'library'}
                                aria-label="مكتبة المكوّنات"
                            >
                                <h4>مكتبة المكوّنات</h4>
                                <div className="teacher-studio__available"><strong>نص وشرح</strong><span>نص عادي</span></div>
                                <p>مكوّنات مستقبلية · غير متاحة</p>
                                <ul>
                                    {futureComponents.map(([mark, label]) => (
                                        <li key={label}><span aria-hidden="true">{mark}</span>{label}</li>
                                    ))}
                                </ul>
                            </section>
                        ) : null}
                    </div>
                </>
            )}
        </section>
    );
}
