import React from 'react';
import { AreaTrendChart } from '../ui/AreaTrendChart';
import { ShellCard } from '../ui/ShellCard';

interface LearningChartProps {
  labels?: string[];
  values?: number[];
  title?: string;
  subtitle?: string;
}

/**
 * Removed hardcoded "[45, 62, 52, 78, 72, 90, 82]" demo data.
 * Renders real series only, with an honest EmptyState when empty.
 */
export const LearningChart: React.FC<LearningChartProps> = ({
  labels = [],
  values = [],
  title = 'Learning activity',
  subtitle = 'Actual performance over time',
}) => {
  return (
    <ShellCard title={title} subtitle={subtitle}>
      <AreaTrendChart
        labels={labels}
        series={[{ id: 'score', label: 'Score', color: '#224228', values }]}
        height={200}
      />
    </ShellCard>
  );
};
