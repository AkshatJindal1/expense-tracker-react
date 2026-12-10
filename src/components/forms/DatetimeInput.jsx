import React from 'react';

const Field = ({ icon, type, value, onChange, error, label }) => (
  <label
    className={`min-w-0 flex items-center gap-3 px-4 min-h-14 rounded-m3-md bg-surface-container-low cursor-pointer ${
      error
        ? 'ring-2 ring-error'
        : 'focus-within:ring-2 focus-within:ring-primary'
    }`}
  >
    <span className="material-symbols-outlined text-on-surface-variant">
      {icon}
    </span>
    <input
      type={type}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      // Native picker icons follow the app theme, not the OS one.
      className="w-full min-w-0 bg-transparent outline-none text-body-lg text-on-surface [color-scheme:light] dark:[color-scheme:dark]"
    />
  </label>
);

export const DateTimeInputs = ({
  date,
  time,
  onDateChange,
  onTimeChange,
  dateError,
  timeError,
}) => (
  <div className="grid grid-cols-2 gap-3">
    <Field
      icon="calendar_month"
      type="date"
      label="Date"
      value={date}
      onChange={onDateChange}
      error={dateError}
    />
    <Field
      icon="schedule"
      type="time"
      label="Time"
      value={time}
      onChange={onTimeChange}
      error={timeError}
    />
  </div>
);
