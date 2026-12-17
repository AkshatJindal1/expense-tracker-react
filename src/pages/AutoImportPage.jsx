import React from 'react';
import { EmailImportSection } from '../components/EmailImportSection.jsx';
import { SplitwiseSection } from '../components/SplitwiseSection.jsx';
import { TopAppBar } from '../components/m3.jsx';

/**
 * Where transactions are imported from automatically: bank alert emails
 * (docs/email-import-setup.md) and Splitwise. What they bring in waits in
 * the Inbox.
 */
export const AutoImportPage = ({ onBack }) => (
  <div className="page active px-4 pb-24 text-on-surface">
    <TopAppBar title="Auto import" onBack={onBack} />
    <div className="space-y-8">
      <EmailImportSection />
      <SplitwiseSection />
    </div>
  </div>
);
