import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import ThemeToggle from './ThemeToggle';
import Avatar from './Avatar';
import logo2 from '../../assets/images/logo2.png';

/**
 * The frame every signed-in page sits in.
 *
 *   phones (< md)   top bar (logo, theme, sign out) + floating bottom tab bar
 *   tablets (md)    slim icon rail on the left
 *   desktop (lg+)   full sidebar with labels
 *
 * `nav` items: { key, label, icon, to, isActive?(location) }. Without
 * isActive an item is active when the path matches `to` exactly.
 * `title` / `subtitle` head the page; `actions` sit on the right of the header.
 */
const isItemActive = (item, location) =>
  item.isActive ? item.isActive(location) : location.pathname === item.to;

const NavItem = ({ item, active }) => {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      aria-current={active ? 'page' : undefined}
      title={item.label}
      className={`group flex items-center gap-3 h-11 rounded-2xl px-3 lg:px-3.5 text-[13px] font-medium justify-center lg:justify-start ${
        active ? 'bg-primary text-on-primary shadow-pop' : 'text-muted hover:text-ink hover:bg-hover'
      }`}
    >
      <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={active ? 2.1 : 1.8} />
      <span className="hidden lg:inline truncate">{item.label}</span>
    </Link>
  );
};

const AppShell = ({ nav, title, subtitle, actions, user, roleLabel, onLogout, children }) => {
  const location = useLocation();

  return (
    <div className="h-full w-full flex app-bg text-ink">
      {/* ---------------- Sidebar / rail (md and up) ---------------- */}
      <aside className="hidden md:flex flex-col shrink-0 w-[76px] lg:w-[232px] m-3 mr-0 p-3 lg:p-4 rounded-[28px] bg-rail border border-card-border shadow-card backdrop-blur-xl">
        <div className="h-12 flex items-center justify-center lg:justify-start lg:px-1.5 mb-6">
          <img src={logo2} alt="APIIT" width="4055" height="1875" className="h-9 lg:h-11 w-auto object-contain dark:invert dark:hue-rotate-180 dark:brightness-[1.15]" />
        </div>

        <p className="hidden lg:block px-3.5 mb-2 text-[10.5px] font-medium uppercase tracking-[0.12em] text-faint">Menu</p>
        <nav aria-label="Main" className="flex flex-col gap-1.5">
          {nav.map((item) => (
            <NavItem key={item.key} item={item} active={isItemActive(item, location)} />
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-2 pt-4">
          <div className="hidden lg:flex items-center justify-between rounded-2xl bg-inset px-3 py-2">
            <span className="text-[12px] text-muted">Theme</span>
            <ThemeToggle />
          </div>
          <ThemeToggle compact className="lg:hidden mx-auto" />
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="flex items-center gap-3 h-11 rounded-2xl px-3 lg:px-3.5 text-[13px] font-medium text-muted hover:text-rose-600 hover:bg-bad-soft justify-center lg:justify-start cursor-pointer"
          >
            <LogOut className="w-[18px] h-[18px] shrink-0" strokeWidth={1.8} />
            <span className="hidden lg:inline">Sign out</span>
          </button>
        </div>
      </aside>

      {/* ---------------- Page ---------------- */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="shrink-0 px-4 md:px-6 pt-4 md:pt-5 pb-3 md:pb-4 flex items-center gap-3">
          <img src={logo2} alt="APIIT" width="4055" height="1875" className="md:hidden h-8 w-auto -ml-1 object-contain dark:invert dark:hue-rotate-180 dark:brightness-[1.15]" />

          <div className="hidden md:block min-w-0">
            <h1 className="text-[22px] lg:text-[24px] font-semibold tracking-tight text-ink truncate">{title}</h1>
            {subtitle && <p className="text-[12.5px] text-muted truncate mt-0.5">{subtitle}</p>}
          </div>

          <div className="ml-auto flex items-center gap-2">
            {actions}
            <ThemeToggle compact className="md:hidden" />
            <div className="flex items-center gap-2.5 md:pl-1.5 lg:pl-3 lg:ml-1 lg:border-l border-line">
              <Avatar user={user} size={40} />
              <div className="hidden lg:block min-w-0 max-w-[180px] pr-1">
                <p className="text-[13px] font-medium text-ink truncate">{user?.name || user?.email || '—'}</p>
                <p className="text-[11px] text-muted truncate">{roleLabel}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className="md:hidden w-10 h-10 rounded-full bg-subtle hover:bg-hover text-ink flex items-center justify-center cursor-pointer"
            >
              <LogOut className="w-[17px] h-[17px]" strokeWidth={1.9} />
            </button>
          </div>
        </header>

        {/* Page title on phones sits under the bar, where there is room for it */}
        <div className="md:hidden px-4 pb-3">
          <h1 className="text-[21px] font-semibold tracking-tight text-ink">{title}</h1>
          {subtitle && <p className="text-[12px] text-muted mt-0.5">{subtitle}</p>}
        </div>

        <main className="flex-1 overflow-y-auto px-4 md:px-6 pb-28 md:pb-6">{children}</main>
      </div>

      {/* ---------------- Bottom tab bar (phones) ---------------- */}
      <nav
        aria-label="Main"
        className="md:hidden fixed z-40 left-3 right-3 bottom-[max(12px,env(safe-area-inset-bottom))] p-1.5 rounded-full bg-card/90 backdrop-blur-xl border border-card-border shadow-pop flex items-center justify-between gap-1"
      >
        {nav.map((item) => {
          const active = isItemActive(item, location);
          const Icon = item.icon;
          return (
            <Link
              key={item.key}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              className={`h-12 rounded-full flex items-center justify-center gap-2 text-[12.5px] font-medium ${
                active ? 'flex-[1.6] bg-primary text-on-primary px-4' : 'flex-1 text-muted hover:text-ink'
              }`}
            >
              <Icon className="w-[19px] h-[19px] shrink-0" strokeWidth={active ? 2.1 : 1.8} />
              {active && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>
    </div>
  );
};

export default AppShell;
