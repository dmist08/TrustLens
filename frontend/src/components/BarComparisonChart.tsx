import React, { useEffect, useRef } from 'react';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LinearScale,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
);

export interface ChartDatasetSpec {
  label: string;
  data: number[];
  backgroundColor: string;
  borderColor?: string;
}

interface BarComparisonChartProps {
  title: string;
  labels: string[];
  datasets: ChartDatasetSpec[];
  yAxisMax?: number;
  valueSuffix?: string;
  height?: number;
}

export const BarComparisonChart: React.FC<BarComparisonChartProps> = ({
  title,
  labels,
  datasets,
  yAxisMax,
  valueSuffix = '',
  height = 240,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart<'bar'> | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels,
        datasets: datasets.map((ds) => ({
          label: ds.label,
          data: ds.data,
          backgroundColor: ds.backgroundColor,
          borderColor: ds.borderColor ?? ds.backgroundColor,
          borderWidth: 1,
          borderRadius: 2,
          maxBarThickness: 36,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 12,
              padding: 12,
              color: '#1d273b',
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                `${ctx.dataset.label}: ${ctx.parsed.y}${valueSuffix}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#3b4859' },
          },
          y: {
            beginAtZero: true,
            ...(yAxisMax !== undefined ? { max: yAxisMax } : {}),
            grid: { color: '#e6eaef' },
            ticks: {
              color: '#3b4859',
              callback: (v) => `${v}${valueSuffix}`,
            },
          },
        },
      },
    };

    chartRef.current = new Chart(canvas, config);

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [labels, datasets, yAxisMax, valueSuffix]);

  return (
    <div>
      <div style={{ height: `${height}px`, position: 'relative' }}>
        <canvas ref={canvasRef} aria-label={title} role="img">
          {title}
        </canvas>
      </div>
    </div>
  );
};
