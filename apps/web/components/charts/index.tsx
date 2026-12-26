'use client';
import dynamic from 'next/dynamic';

const frame = (height: number) =>
  function ChartFrame() {
    return <div aria-hidden style={{ height }} />;
  };

// The chart library loads with the first chart, not with the app.
export const StackedColumns = dynamic(() => import('./stacked-columns'), {
  ssr: false,
  loading: frame(286),
});
export const RunningTotal = dynamic(() => import('./running-total'), {
  ssr: false,
  loading: frame(256),
});
