import type { KeyboardEvent } from "react";

export interface TabDefinition<Id extends string> {
  id: Id;
  label: string;
}

interface TabListProps<Id extends string> {
  label: string;
  idPrefix: string;
  tabs: readonly TabDefinition<Id>[];
  activeId: Id;
  onChange: (id: Id) => void;
}

export function tabId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

export function panelId(idPrefix: string, id: string): string {
  return `${idPrefix}-panel-${id}`;
}

export function TabList<Id extends string>({ label, idPrefix, tabs, activeId, onChange }: TabListProps<Id>) {
  function selectTab(id: Id): void {
    onChange(id);
    document.getElementById(tabId(idPrefix, id))?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const lastIndex = tabs.length - 1;
    const targetIndex = {
      ArrowRight: index === lastIndex ? 0 : index + 1,
      ArrowLeft: index === 0 ? lastIndex : index - 1,
      Home: 0,
      End: lastIndex,
    }[event.key];
    const target = targetIndex === undefined ? undefined : tabs[targetIndex];
    if (target) {
      event.preventDefault();
      selectTab(target.id);
    }
  }

  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          id={tabId(idPrefix, tab.id)}
          type="button"
          role="tab"
          className={`tabs__tab${tab.id === activeId ? " tabs__tab--active" : ""}`}
          aria-selected={tab.id === activeId}
          aria-controls={panelId(idPrefix, tab.id)}
          tabIndex={tab.id === activeId ? 0 : -1}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => handleKeyDown(event, index)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}
