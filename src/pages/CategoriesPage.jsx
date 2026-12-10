import React, { useState, useMemo } from 'react';
import {
  EmptyState,
  IconButton,
  PageFab,
  SectionHeading,
  SelectionAppBar,
  StickyHeader,
  TopAppBar,
} from '../components/m3.jsx';
import { CategoryCard } from '../components/CategoryCard';
import { useAppData } from '../context/appData.js';

export const CategoriesPage = ({ onBack, onAddNew, onEdit, onDelete }) => {
  const { categories } = useAppData();
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());

  const groupedCategories = useMemo(() => {
    return categories.reduce((acc, cat) => {
      const { transactionType } = cat;
      if (!acc[transactionType]) acc[transactionType] = [];
      acc[transactionType].push(cat);
      return acc;
    }, {});
  }, [categories]);

  // ... (selection logic similar to AccountsPage) ...
  const handleCardClick = (category) => {
    if (isSelecting) {
      const newSelectedIds = new Set(selectedIds);
      if (newSelectedIds.has(category.id)) {
        newSelectedIds.delete(category.id);
      } else {
        newSelectedIds.add(category.id);
      }
      setSelectedIds(newSelectedIds);
    } else {
      onEdit(category);
    }
  };

  const toggleSelectionMode = () => {
    if (isSelecting) {
      setSelectedIds(new Set());
    }
    setIsSelecting(!isSelecting);
  };

  const handleDeleteSelected = () => {
    onDelete(Array.from(selectedIds));
    toggleSelectionMode();
  };

  const groups = Object.entries(groupedCategories);

  return (
    <div className="page active text-on-surface min-h-screen">
      <StickyHeader selecting={isSelecting}>
        {isSelecting ? (
          <SelectionAppBar
            count={selectedIds.size}
            onCancel={toggleSelectionMode}
            onDelete={handleDeleteSelected}
          />
        ) : (
          <TopAppBar title="Categories" onBack={onBack}>
            <IconButton
              icon="checklist"
              label="Select categories"
              onClick={toggleSelectionMode}
            />
          </TopAppBar>
        )}
      </StickyHeader>

      <div className="px-4 pb-24">
        {groups.length === 0 && (
          <EmptyState icon="category">No categories yet</EmptyState>
        )}
        {groups.map(([type, items]) => (
          <section key={type}>
            <SectionHeading>{type}</SectionHeading>
            <div className="space-y-2">
              {items.map((cat) => (
                <CategoryCard
                  key={cat.id}
                  category={cat}
                  isSelecting={isSelecting}
                  isSelected={selectedIds.has(cat.id)}
                  onClick={handleCardClick}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      {!isSelecting && (
        <PageFab icon="add" label="Add category" onClick={onAddNew} />
      )}
    </div>
  );
};
