import React from 'react';
import { ListItemCard } from './m3.jsx';

const typeIcons = {
  Expense: 'north_east',
  Income: 'south_west',
  Transfer: 'swap_horiz',
};

export const CategoryCard = ({
  category,
  isSelecting,
  isSelected,
  onClick,
}) => (
  <ListItemCard
    icon={typeIcons[category.transactionType] || 'category'}
    headline={category.name}
    isSelecting={isSelecting}
    isSelected={isSelected}
    onClick={() => onClick(category)}
  />
);
