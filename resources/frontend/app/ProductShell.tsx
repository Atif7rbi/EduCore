import '../../css/admin-shell-polish.css';
import '../../css/admin-curricula-user.css';

import {
    type PropsWithChildren,
    useState,
} from 'react';
import {
    NavLink,
    useNavigate,
} from 'react-router-dom';

import {
    Button,
    Container,
    Feedback,
} from '../ui';

import {
    useAuth,
} from '../auth/AuthProvider';

interface NavigationItem {
    label: string;
    to: string;
    end?: boolean;
}

interface ProductShellProps
    extends PropsWithChildren {
    areaLabel: string;
    navigation: NavigationItem[];
}

function roleLabel(
    role: string,
): string {
    switch (role) {
        case 'admin':
            return 'مدير النظام';
        case 'teacher':
            return 'معلم';
        default:
            return 'متعلم';
    }
}

function NavigationIcon({
    to,
}: {
    to: string;
}) {
    const common = {
        width: 20,
        height: 20,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        'aria-hidden': true,
    };

    if (to.endsWith('/students')) {
        return (
            <svg {...common}>
                <circle cx="12" cy="8" r="3" />
                <path d="M6 20a6 6 0 0 1 12 0" />
                <path d="M4 6l8-3 8 3-8 3-8-3Z" />
            </svg>
        );
    }

    if (to.endsWith('/teachers')) {
        return (
            <svg {...common}>
                <circle cx="12" cy="7" r="3" />
                <path d="M5 20a7 7 0 0 1 14 0" />
                <path d="M4 4h4M16 4h4" />
            </svg>
        );
    }

    if (to.endsWith('/content')) {
        return (
            <svg {...common}>
                <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21z" />
                <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5A2.5 2.5 0 0 1 20 21z" />
            </svg>
        );
    }

    if (to.endsWith('/curricula') || to.endsWith('/curriculum')) {
        return (
            <svg {...common}>
                <path d="M4 7h16M6 4h12v16H6z" />
                <path d="M9 11h6M9 15h6" />
            </svg>
        );
    }

    if (to.endsWith('/exams')) {
        return (
            <svg {...common}>
                <path d="M7 3h8l4 4v14H7z" />
                <path d="M15 3v5h5M10 12h6M10 16h6" />
            </svg>
        );
    }

    if (to.endsWith('/results')) {
        return (
            <svg {...common}>
                <path d="M5 19V9M12 19V5M19 19v-7" />
            </svg>
        );
    }

    if (
        to.endsWith('/progress')
        || to.endsWith('/monitoring')
    ) {
        return (
            <svg {...common}>
                <circle cx="12" cy="12" r="8" />
                <path d="m8.5 12 2.2 2.2 4.8-5" />
            </svg>
        );
    }

    return (
        <svg {...common}>
            <path d="m4 11 8-7 8 7" />
            <path d="M6 10v10h12V10" />
        </svg>
    );
}

function CollapseIcon({ collapsed }: { collapsed: boolean }) {
    return (
        <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            {collapsed ? (
                <path d="m9 6 6 6-6 6" />
            ) : (
                <path d="m15 6-6 6 6 6" />
            )}
        </svg>
    );
}

export function ProductShell({
    areaLabel,
    children,
    navigation,
}: ProductShellProps) {
    const {
        user,
        logout,
    } = useAuth();

    const navigate = useNavigate();

    const sidebarStorageKey = user
        ? `educore.sidebar.${user.id}.${areaLabel}`
        : null;

    const [isSidebarCollapsed, setIsSidebarCollapsed] =
        useState(() => {
            if (!sidebarStorageKey || typeof window === 'undefined') {
                return false;
            }

            return window.localStorage.getItem(sidebarStorageKey) === 'collapsed';
        });

    const [isLoggingOut, setIsLoggingOut] =
        useState(false);
    const [logoutError, setLogoutError] =
        useState(false);

    function toggleSidebar() {
        const next = !isSidebarCollapsed;
        setIsSidebarCollapsed(next);

        if (sidebarStorageKey) {
            window.localStorage.setItem(
                sidebarStorageKey,
                next ? 'collapsed' : 'expanded',
            );
        }
    }

    async function handleLogout() {
        setLogoutError(false);
        setIsLoggingOut(true);

        try {
            await logout();
            navigate('/login', { replace: true });
        } catch {
            setLogoutError(true);
            setIsLoggingOut(false);
        }
    }

    if (!user) {
        return null;
    }

    const userInitial =
        user.name.trim().charAt(0).toUpperCase() || 'U';

    return (
        <div className="authenticated-shell" data-workspace-role={user.role}>
            <header className="authenticated-shell__header">
                <Container className="authenticated-shell__header-inner">
                    <div className="authenticated-shell__identity">
                        <span className="authenticated-shell__brand-mark" aria-hidden="true">
                            <span />
                        </span>
                        <span className="authenticated-shell__brand">
                            EduCore
                        </span>
                        <span className="authenticated-shell__area">
                            {areaLabel}
                        </span>
                    </div>

                    <div className="authenticated-shell__account">
                        <span className="authenticated-shell__avatar" aria-hidden="true">
                            {userInitial}
                        </span>
                        <div className="authenticated-shell__user">
                            <strong>{user.name}</strong>
                            <span>{roleLabel(user.role)}</span>
                        </div>
                        <Button
                            variant="secondary"
                            size="sm"
                            isLoading={isLoggingOut}
                            onClick={() => {
                                void handleLogout();
                            }}
                        >
                            تسجيل الخروج
                        </Button>
                    </div>
                </Container>
            </header>

            <Container
                className={
                    isSidebarCollapsed
                        ? 'authenticated-shell__layout authenticated-shell__layout--sidebar-collapsed'
                        : 'authenticated-shell__layout'
                }
            >
                <aside
                    className={
                        isSidebarCollapsed
                            ? 'authenticated-shell__sidebar authenticated-shell__sidebar--collapsed'
                            : 'authenticated-shell__sidebar'
                    }
                >
                    <button
                        type="button"
                        className="authenticated-shell__sidebar-toggle"
                        aria-label={isSidebarCollapsed ? 'فتح القائمة الجانبية' : 'طي القائمة الجانبية'}
                        aria-expanded={!isSidebarCollapsed}
                        aria-controls="workspace-navigation"
                        onClick={toggleSidebar}
                    >
                        <CollapseIcon collapsed={isSidebarCollapsed} />
                        <span>{isSidebarCollapsed ? 'فتح' : 'طي القائمة'}</span>
                    </button>

                    <nav
                        id="workspace-navigation"
                        className="authenticated-shell__navigation"
                        aria-label={`التنقل — ${areaLabel}`}
                    >
                        {navigation.map(({ end, label, to }) => (
                            <NavLink
                                key={to}
                                to={to}
                                end={end}
                                title={isSidebarCollapsed ? label : undefined}
                                aria-label={isSidebarCollapsed ? label : undefined}
                                className={({ isActive }) =>
                                    isActive
                                        ? 'authenticated-shell__nav-link authenticated-shell__nav-link--active'
                                        : 'authenticated-shell__nav-link'
                                }
                            >
                                <NavigationIcon to={to} />
                                <span>{label}</span>
                            </NavLink>
                        ))}
                    </nav>
                </aside>

                <main className="authenticated-shell__content">
                    {logoutError ? (
                        <Feedback tone="danger">
                            تعذر تسجيل الخروج. أعد المحاولة.
                        </Feedback>
                    ) : null}

                    {children}
                </main>
            </Container>
        </div>
    );
}

export const learnerNavigation: NavigationItem[] = [
    { label: 'الرئيسية', to: '/portal/student', end: true },
    { label: 'المناهج', to: '/portal/student/curriculum' },
    { label: 'الاختبارات', to: '/portal/student/exams' },
    { label: 'النتائج', to: '/portal/student/results' },
    { label: 'التقدم', to: '/portal/student/progress' },
];

export const teacherNavigation: NavigationItem[] = [
    {
        label: 'مساحة التأليف',
        to: '/portal/teacher/workspace',
    },
    {
        label: 'طلبات الالتحاق',
        to: '/portal/teacher/enrollments',
    },
    {
        label: 'طلابي',
        to: '/portal/teacher/students',
    },
    {
        label: 'متابعة الطلاب',
        to: '/portal/teacher/monitoring',
    },
];

export const adminNavigation: NavigationItem[] = [
    { label: 'الرئيسية', to: '/admin', end: true },
    { label: 'المعلمون', to: '/admin/teachers' },
    { label: 'الطلاب', to: '/admin/students' },
    { label: 'المناهج', to: '/admin/curricula' },
    { label: 'المحتوى', to: '/admin/content' },
];
