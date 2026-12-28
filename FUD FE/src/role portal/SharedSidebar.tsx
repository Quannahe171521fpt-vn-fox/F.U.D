import React, { useMemo, useState } from 'react';
import { ChevronDownIcon, CloseIcon, SearchIcon } from '../components/Icons';

export interface SidebarItem {
  id: string;
  name: string;
  icon?: React.ReactNode;
  counter?: string;
  showBadgeDot?: boolean;
  badgeCount?: number;
  pill?: {
    count: number | string;
    label: string;
    color?: string;
    textColor?: string;
  };
}

export interface SidebarSection {
  id?: string;
  label: string;
  items: SidebarItem[];
  showBadgeDot?: boolean;
  badgeCount?: number;
  defaultCollapsed?: boolean;
}

interface SharedSidebarProps {
  roleBadge: string;
  roleBadgeColor?: { bg: string; text: string };
  title: string;
  subText: string;
  sections: SidebarSection[];
  activeId: string;
  onSelect: (id: string) => void;
  onLogout?: () => void;
  footerContent?: React.ReactNode;
  collapsibleSections?: boolean;
  searchable?: boolean;
}

export const SharedSidebar: React.FC<SharedSidebarProps> = ({
  roleBadge,
  roleBadgeColor,
  title,
  subText,
  sections,
  activeId,
  onSelect,
  footerContent,
  collapsibleSections = false,
  searchable = false,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    sections.forEach((sec, idx) => {
      const key = sec.id || sec.label || String(idx);
      const hasActive = sec.items.some((item) => item.id === activeId);
      initial[key] = Boolean(sec.defaultCollapsed && !hasActive);
    });
    return initial;
  });

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        items: sec.items.filter(
          (item) =>
            item.name.toLowerCase().includes(normalizedQuery) ||
            (item.counter && item.counter.toLowerCase().includes(normalizedQuery))
        ),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [sections, normalizedQuery]);

  const activeItemName = sections
    .flatMap((sec) => sec.items)
    .find((item) => item.id === activeId)?.name;

  const toggleSection = (key: string) => {
    setCollapsedMap((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <aside className="manager-sidebar">
      {/* Brand Header */}
      <div className="sidebar-brand-block">
        <div className="sidebar-brand-header-row">
          <div>
            <div
              className="sidebar-brand-badge"
              style={
                roleBadgeColor
                  ? { backgroundColor: roleBadgeColor.bg, color: roleBadgeColor.text }
                  : undefined
              }
            >
              {roleBadge}
            </div>
            <h2 className="sidebar-brand-title">{title}</h2>
            <span className="sidebar-subtext">{subText}</span>
            {!mobileMenuOpen && activeItemName && (
              <div className="sidebar-mobile-active-pill">Đang mở: {activeItemName}</div>
            )}
          </div>

          {/* Nút 3 gạch trên màn hình điện thoại / mobile */}
          <button
            type="button"
            className="sidebar-mobile-toggle"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Mở hoặc đóng menu điều hướng"
            aria-expanded={mobileMenuOpen}
            aria-controls="sidebar-nav-list"
          >
            <span className={`bar ${mobileMenuOpen ? 'open' : ''}`}></span>
            <span className={`bar ${mobileMenuOpen ? 'open' : ''}`}></span>
            <span className={`bar ${mobileMenuOpen ? 'open' : ''}`}></span>
          </button>
        </div>

        {searchable && (
          <div className="sidebar-search-wrap">
            <span className="sidebar-search-icon" aria-hidden="true">
              <SearchIcon size={14} />
            </span>
            <input
              type="search"
              className="sidebar-search-input"
              placeholder="Tìm nhanh chức năng..."
              aria-label="Tìm nhanh chức năng quản lý"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="sidebar-search-clear"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setSearchQuery('')}
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Nav List */}
      <nav
        id="sidebar-nav-list"
        aria-label={title}
        className={`sidebar-nav-list ${mobileMenuOpen ? 'mobile-visible' : ''}`}
      >
        {filteredSections.length === 0 ? (
          <div className="sidebar-search-empty">
            Không tìm thấy chức năng phù hợp &ldquo;{searchQuery}&rdquo;
          </div>
        ) : (
          filteredSections.map((sec, secIdx) => {
            const secKey = sec.id || sec.label || String(secIdx);
            const hasActiveItem = sec.items.some((item) => item.id === activeId);
            const isCollapsed =
              collapsibleSections &&
              !normalizedQuery &&
              !hasActiveItem &&
              Boolean(collapsedMap[secKey]);

            return (
              <div key={secKey} className="sidebar-section-group">
                {sec.label && (
                  collapsibleSections ? (
                    <button
                      type="button"
                      className="sidebar-section-toggle"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleSection(secKey)}
                    >
                      <span className="sidebar-section-toggle-title">{sec.label}</span>
                      <span className="sidebar-section-toggle-meta">
                        {(sec.badgeCount && sec.badgeCount > 0) ? (
                          <span
                            className="sidebar-count-badge"
                            title={`${sec.badgeCount} mục cần xử lý`}
                          >
                            {sec.badgeCount}
                            <span className="sr-only"> mục cần xử lý</span>
                          </span>
                        ) : sec.showBadgeDot ? (
                          <span className="sidebar-dot-badge" title="Có yêu cầu/vi phạm mới cần xử lý">
                            <span className="sr-only">Có mục mới cần xử lý</span>
                          </span>
                        ) : null}
                        <span
                          className={`sidebar-section-chevron ${isCollapsed ? 'collapsed' : ''}`}
                          aria-hidden="true"
                        >
                          <ChevronDownIcon size={13} />
                        </span>
                      </span>
                    </button>
                  ) : (
                    <div className="sidebar-nav-section-label sidebar-section-label-row">
                      <span>{sec.label}</span>
                      {(sec.badgeCount && sec.badgeCount > 0) ? (
                        <span
                          className="sidebar-count-badge"
                          title={`${sec.badgeCount} mục cần xử lý`}
                        >
                          {sec.badgeCount}
                          <span className="sr-only"> mục cần xử lý</span>
                        </span>
                      ) : sec.showBadgeDot && (
                        <span className="sidebar-dot-badge" title="Có yêu cầu/vi phạm mới cần xử lý">
                          <span className="sr-only">Có mục mới cần xử lý</span>
                        </span>
                      )}
                    </div>
                  )
                )}
                {!isCollapsed && (
                  <div className="sidebar-section-items">
                    {sec.items.map((item) => {
                      const isActive = activeId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => {
                            onSelect(item.id);
                            setMobileMenuOpen(false);
                          }}
                        >
                          <span className="nav-item-indicator"></span>
                          {item.icon && (
                            <span
                              aria-hidden="true"
                              className={`nav-item-icon ${isActive ? 'active' : ''}`}
                            >
                              {item.icon}
                            </span>
                          )}
                          <div className="nav-item-content">
                            <div className="nav-item-title-row">
                              <span className="nav-item-name">{item.name}</span>
                              {(item.badgeCount && item.badgeCount > 0) ? (
                                <span
                                  className="sidebar-count-badge"
                                  title={`${item.badgeCount} thông báo/mục mới`}
                                >
                                  {item.badgeCount}
                                  <span className="sr-only"> mục cần xử lý</span>
                                </span>
                              ) : item.showBadgeDot && (
                                <span className="sidebar-dot-badge" title="Có thông báo mới">
                                  <span className="sr-only">Đang mở</span>
                                </span>
                              )}
                            </div>
                            {item.counter && (
                              <span className="nav-item-counter">{item.counter}</span>
                            )}
                          </div>
                          {item.pill && (
                            <span
                              className="sidebar-alert-pill"
                              style={
                                item.pill.color
                                  ? {
                                      backgroundColor: item.pill.color,
                                      color: item.pill.textColor || '#FFFFFF',
                                    }
                                  : undefined
                              }
                              title={item.pill.label}
                            >
                              {item.pill.count} {item.pill.label}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </nav>
      {footerContent && (
        <div className="sidebar-footer-wrap">
          {footerContent}
        </div>
      )}
    </aside>
  );
};
