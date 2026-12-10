import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppData } from '../context/appData.js';

export const AddAccountPage = ({ onSave, onBack, onDelete }) => {
  const { openSelectionSheet } = useAppData();
  const location = useLocation();
  const initialData = location.state?.initialData;
  const isEditing = !!initialData;

  const [name, setName] = useState(initialData?.name || '');
  const [type, setType] = useState(initialData?.type || '');
  const [initialBalance, setInitialBalance] = useState(
    initialData?.balance || '0'
  );
  const [isJoint, setIsJoint] = useState(false);
  const [errors, setErrors] = useState({});

  const validate = () => {
    const newErrors = {};
    if (!name) newErrors.name = 'Account name is required.';
    if (!type) newErrors.type = 'Account type is required.';
    return newErrors;
  };

  const handleSave = () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    const accountData = { id: initialData?.id, name, type };
    // Balance and joint status are only set on creation. A joint account holds
    // its real balance; myShare is the user's part of its spending.
    if (!isEditing) {
      accountData.balance = parseFloat(initialBalance) || 0;
      if (isJoint) accountData.myShare = 0.5;
    }
    onSave(accountData);
  };

  return (
    <div className="page p-4 active text-gray-800 dark:text-gray-200">
      <div className="flex justify-between items-center mb-4">
        <div className="flex items-center">
          <button onClick={onBack} className="material-symbols-outlined mr-2">
            arrow_back
          </button>
          <h1 className="text-2xl font-medium">
            {isEditing ? 'Edit Account' : 'Add Account'}
          </h1>
        </div>
        {isEditing && (
          <button
            onClick={() => onDelete(initialData.id)}
            className="text-red-600 dark:text-red-400 material-symbols-outlined"
          >
            delete
          </button>
        )}
      </div>
      <div className="space-y-4">
        <input
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors({ ...errors, name: '' });
          }}
          placeholder="Account Name"
          className={`w-full bg-gray-100 dark:bg-slate-700 p-3 rounded-lg placeholder-gray-500 dark:placeholder-gray-400 text-gray-800 dark:text-gray-200 border ${
            errors.name
              ? 'border-red-600 dark:border-red-400'
              : 'border-transparent'
          } focus:border-blue-500 focus:ring-0 outline-none`}
        />
        {errors.name && (
          <p className="text-red-600 dark:text-red-400 text-sm">
            {errors.name}
          </p>
        )}
        <div
          onClick={() => {
            openSelectionSheet(
              'Select Type',
              ['Bank', 'Credit Card', 'Wallet', 'Splitwise'],
              type,
              setType
            );
            if (errors.type) setErrors({ ...errors, type: '' });
          }}
          className={`form-row cursor-pointer bg-white dark:bg-slate-800 p-3 rounded-lg flex justify-between items-center ${
            errors.type ? 'border border-red-600 dark:border-red-400' : ''
          }`}
        >
          <div className="flex items-center">
            <span className="material-symbols-outlined mr-3 text-gray-500 dark:text-gray-400">
              category
            </span>
            <span className="form-label text-gray-800 dark:text-gray-200">
              Type
            </span>
          </div>
          <span className="form-value text-gray-600 dark:text-gray-300">
            {type || 'Select Type'}
          </span>
        </div>
        {errors.type && (
          <p className="text-red-600 dark:text-red-400 text-sm">
            {errors.type}
          </p>
        )}
        {!isEditing && (
          <label className="cursor-pointer bg-white dark:bg-slate-800 p-3 rounded-lg flex items-center justify-between">
            <div className="flex items-center">
              <span className="material-symbols-outlined mr-3 text-gray-500 dark:text-gray-400">
                group
              </span>
              <div className="flex flex-col">
                <span className="text-gray-800 dark:text-gray-200">
                  Joint Account
                </span>
                <span className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Shared 50/50 with your partner. Enter the real balance.
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isJoint}
              onChange={(e) => setIsJoint(e.target.checked)}
              className="w-5 h-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-600 dark:bg-slate-700"
            />
          </label>
        )}
        {!isEditing && (
          <div>
            <label className="text-sm font-normal text-gray-700 dark:text-gray-300 mb-1 px-1">
              Inital Balance
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={initialBalance}
              onChange={(e) => setInitialBalance(e.target.value)}
              className="w-full bg-gray-100 dark:bg-slate-700 p-3 rounded-lg placeholder-gray-500 dark:placeholder-gray-400 text-gray-800 dark:text-gray-200 border border-transparent focus:border-blue-500 focus:ring-0 outline-none"
            />
          </div>
        )}
      </div>
      <button
        onClick={handleSave}
        className="fab save-fab bg-blue-600 dark:bg-blue-500 text-white"
      >
        <span className="material-symbols-outlined">save</span>
      </button>
    </div>
  );
};
