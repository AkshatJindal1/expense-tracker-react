import React, { useState } from 'react';
import { FormRow } from '../components/forms/FormRow';
import {
  IconButton,
  PageFab,
  TextField,
  TopAppBar,
} from '../components/m3.jsx';
import { useLocation } from 'react-router-dom';
import { useAppData } from '../context/appData.js';

export const AddCategoryPage = ({ onSave, onBack, onDelete }) => {
  const { openSelectionSheet } = useAppData();
  const location = useLocation();
  const initialData = location.state?.initialData;
  const isEditing = !!initialData;

  const [name, setName] = useState(initialData?.name || '');
  const [transactionType, setTransactionType] = useState(
    initialData?.transactionType || ''
  );
  const [errors, setErrors] = useState({});

  const validate = () => {
    const newErrors = {};
    if (!name) newErrors.name = 'Category name is required.';
    if (!transactionType)
      newErrors.transactionType = 'Transaction type is required.';
    return newErrors;
  };

  const handleSave = () => {
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }
    onSave({ id: initialData?.id, name, transactionType });
  };

  return (
    <div className="page active px-4 pb-24 text-on-surface">
      <TopAppBar
        title={isEditing ? 'Edit category' : 'Add category'}
        onBack={onBack}
      >
        {isEditing && (
          <IconButton
            icon="delete"
            label="Delete category"
            onClick={() => onDelete(initialData.id)}
            className="text-error"
          />
        )}
      </TopAppBar>
      <div className="space-y-3">
        <TextField
          icon="label"
          label="Name"
          type="text"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) setErrors({ ...errors, name: '' });
          }}
          placeholder="e.g. Groceries"
          error={errors.name}
        />
        <FormRow
          icon="swap_vert"
          label="Used for"
          value={transactionType}
          placeholder="Select type"
          onClick={() => {
            // Fixed once created: analytics keep each type's totals apart.
            if (isEditing) return;
            openSelectionSheet(
              'Transaction type',
              ['Expense', 'Income', 'Transfer'],
              transactionType,
              setTransactionType
            );
            if (errors.transactionType)
              setErrors({ ...errors, transactionType: '' });
          }}
          error={errors.transactionType}
        />
        {isEditing && (
          <p className="text-body-sm text-on-surface-variant px-4 -mt-1">
            Renaming updates every transaction and the analytics at once. The
            type can&apos;t change.
          </p>
        )}
        {errors.transactionType && (
          <p className="text-error text-body-sm px-4 -mt-2">
            {errors.transactionType}
          </p>
        )}
      </div>
      <PageFab icon="save" label="Save category" onClick={handleSave} />
    </div>
  );
};
