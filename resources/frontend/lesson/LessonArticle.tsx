import { projectLessonContent } from './lessonContent';
import './lesson-article.css';

interface LessonArticleProps {
    version: unknown;
    payload: unknown;
}

const notices = {
    partial: 'بعض محتوى هذا الدرس يستخدم تنسيقًا لا يمكن عرضه.',
    'unsupported-content': 'محتوى هذا الدرس يستخدم تنسيقًا لم يتم عرضه بعد في واجهة المتعلم.',
    'unsupported-version': 'إصدار محتوى هذا الدرس غير مدعوم للعرض.',
};

export function LessonArticle({ version, payload }: LessonArticleProps) {
    const { paragraphs, status } = projectLessonContent(version, payload);

    return (
        <article className="lesson-article" lang="ar" dir="rtl" aria-label="محتوى الدرس">
            {paragraphs.map(({ position, text }) => (
                <p className="lesson-article__paragraph" key={position}><bdi>{text}</bdi></p>
            ))}
            {status !== 'complete' && <p className="lesson-article__notice">{notices[status]}</p>}
        </article>
    );
}
