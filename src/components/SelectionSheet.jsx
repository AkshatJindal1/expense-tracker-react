import React from 'react';
import { BottomSheetHandle } from './BottomSheetHandle';

const field = (item, key, fallback = null) =>
  typeof item === 'object' && item !== null ? item[key] : fallback;

export const SelectionSheet = ({ config, onClose }) => {
  if (!config.isOpen) return null;

  const handleItemClick = (value, disabled) => {
    if (disabled) return;
    config.onSelect(value);
    onClose();
  };

  return (
    <div className="modal-overlay visible z-40" onClick={onClose}>
      <div className="bottom-sheet" onClick={(e) => e.stopPropagation()}>
        <BottomSheetHandle />
        <h3 className="text-title-lg text-center mb-3">{config.title}</h3>
        <div className="max-h-[60vh] overflow-y-auto -mx-2">
          {config.items.map((item, index) => {
            const value = field(item, 'value', item);
            // What is shown; the value (e.g. an id) is what onSelect gets.
            const label = field(item, 'label') ?? value;
            const subtext = field(item, 'subtext');
            const subtextLeft = field(item, 'subtextLeft');
            const subtextRight = field(item, 'subtextRight');
            const disabled = field(item, 'disabled', false);
            const isSelected = config.currentValue === value;

            if (disabled) {
              // Section header, e.g. "Recent".
              return (
                <div
                  key={value + index}
                  className="px-4 pt-4 pb-1 text-label-md text-primary select-none"
                >
                  {label}
                </div>
              );
            }

            return (
              <button
                type="button"
                key={value + index}
                onClick={() => handleItemClick(value, disabled)}
                className={`w-full text-left flex items-center gap-3 px-4 py-3 rounded-m3-lg transition-colors ${
                  isSelected
                    ? 'bg-secondary-container text-on-secondary-container'
                    : 'hover:bg-on-surface/5 active:bg-on-surface/10'
                }`}
              >
                <span className="flex-grow min-w-0">
                  <span className="block text-body-lg">{label}</span>
                  {subtext && (
                    <span className="block text-body-sm text-on-surface-variant">
                      {subtext}
                    </span>
                  )}
                  {(subtextLeft || subtextRight) && (
                    <span className="flex justify-between gap-2 text-body-sm text-on-surface-variant">
                      <span>{subtextLeft}</span>
                      <span className="italic">{subtextRight}</span>
                    </span>
                  )}
                </span>
                {isSelected && (
                  <span className="material-symbols-outlined">check</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
