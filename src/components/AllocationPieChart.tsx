import { h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BudgetItem, getTagColor } from '../parser';
import { ChartGroup, ChartGroupBy, getAccountColors, groupItemsForChart } from '../chartGroups';
import { getFaintColorClass } from '../tagUtils';
import { filterCollidingLabels, getSliceLabelPoint } from './chartGeometry';
import { normalizeTag } from './tagSelection';

interface PieChartProps {
  items: BudgetItem[];
  totals: {
    income: number;
    totalAllocated: number;
    unallocated: number;
    categoryTotals: Record<string, number>;
  };
  tagColors: Record<string, string>;
  chartSize: number;
  groupBy: ChartGroupBy;
  onGroupByChange: (groupBy: ChartGroupBy) => void;
  onTagColorChange: (tag: string, color: string) => void;
  onTagRename: (oldTag: string, newTag: string) => void;
  onTagDelete: (tag: string) => void;
}

interface PieSlice {
  /** The group this slice shows; none for the unallocated rest. */
  group: ChartGroup | null;
  name: string;
  value: number;
  color: string;
  percentage: number;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  isFullCircle: boolean;
}

const FULL_CIRCLE = Math.PI * 2;
const DONUT_START_ANGLE = -Math.PI / 2;
const LABEL_THRESHOLD_PERCENT = 3;
const MIN_LABEL_ANGLE_GAP = 0.17;
const MIN_CHART_SIZE = 180;
const MAX_CHART_SIZE = 440;

const polarToCartesian = (cx: number, cy: number, radius: number, angleInRadians: number) => ({
  x: cx + radius * Math.cos(angleInRadians),
  y: cy + radius * Math.sin(angleInRadians)
});

const describeDonutSlicePath = (
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngle: number,
  endAngle: number
): string => {
  const outerStart = polarToCartesian(cx, cy, outerRadius, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y}`,
    'Z'
  ].join(' ');
};

export function AllocationPieChart({
  items,
  totals,
  tagColors,
  chartSize,
  groupBy,
  onGroupByChange,
  onTagColorChange,
  onTagRename,
  onTagDelete
}: PieChartProps) {
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editTagValue, setEditTagValue] = useState('');
  const [openGroupKey, setOpenGroupKey] = useState<string | null>(null);
  const tagEditInputRef = useRef<HTMLInputElement>(null);
  // The rename in progress. Removing the input can fire one more blur, which must not save.
  const editingTagRef = useRef<string | null>(null);

  const startTagRename = (tag: string) => {
    editingTagRef.current = tag;
    setEditTagValue(tag);
    setEditingTag(tag);
  };

  const stopTagRename = () => {
    editingTagRef.current = null;
    setEditingTag(null);
  };

  useEffect(() => {
    if (!editingTag || !tagEditInputRef.current) return;
    const input = tagEditInputRef.current;
    input.focus();
    const length = input.value.length;
    input.setSelectionRange(length, length);
  }, [editingTag]);

  const total = totals.totalAllocated + totals.unallocated;

  const pieData = useMemo<PieSlice[]>(() => {
    const groups = groupItemsForChart(items, groupBy);
    const accountColors = getAccountColors(groups);

    const rawSlices: Array<Pick<PieSlice, 'group' | 'name' | 'value' | 'color' | 'percentage'>> = groups.map((group) => ({
      group,
      name: group.label,
      value: group.value,
      color: groupBy === 'account'
        ? accountColors[group.key]
        : tagColors[group.key] || getTagColor(group.key),
      percentage: total > 0 ? (group.value / total) * 100 : 0
    }));

    if (totals.unallocated > 0) {
      rawSlices.push({
        group: null,
        name: 'Unallocated',
        value: totals.unallocated,
        color: '#6b7280',
        percentage: total > 0 ? (totals.unallocated / total) * 100 : 0
      });
    }

    if (total <= 0) return [];

    let currentAngle = DONUT_START_ANGLE;
    return rawSlices.map((slice, index) => {
      const sweep = (slice.percentage / 100) * FULL_CIRCLE;
      const endAngle =
        index === rawSlices.length - 1 ? DONUT_START_ANGLE + FULL_CIRCLE : currentAngle + sweep;
      const span = Math.max(0, endAngle - currentAngle);
      const pieSlice: PieSlice = {
        ...slice,
        startAngle: currentAngle,
        endAngle,
        midAngle: currentAngle + span / 2,
        isFullCircle: span >= FULL_CIRCLE - 0.0001
      };
      currentAngle = endAngle;
      return pieSlice;
    });
  }, [items, groupBy, tagColors, total, totals.unallocated]);

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(amount);

  const size = Math.max(MIN_CHART_SIZE, Math.min(MAX_CHART_SIZE, chartSize));
  const center = size / 2;
  const outerRadius = size / 2 - 2;
  const innerRadius = Math.max(outerRadius * 0.58, 42);
  const labelFontSize = Math.max(11, Math.round(size * 0.07));
  const centerValue = formatCurrency(totals.totalAllocated);

  const labelSlices = useMemo(() => {
    const candidates = pieData
      .filter(slice => slice.percentage >= LABEL_THRESHOLD_PERCENT)
      .map((slice) => {
        const basePoint = getSliceLabelPoint(
          center,
          center,
          innerRadius,
          outerRadius,
          slice.startAngle,
          slice.endAngle
        );

        return {
          ...slice,
          labelX: basePoint.x,
          labelY: basePoint.y
        };
      });

    const filtered = filterCollidingLabels(candidates, MIN_LABEL_ANGLE_GAP);
    return filtered;
  }, [center, innerRadius, outerRadius, pieData]);

  const changeGroupBy = (next: ChartGroupBy) => {
    setOpenGroupKey(null);
    stopTagRename();
    onGroupByChange(next);
  };

  const commitTagRename = (tag: string) => {
    if (editingTagRef.current !== tag) return;
    stopTagRename();
    const nextTag = editTagValue.trim();
    if (!nextTag || nextTag === tag) return;
    setOpenGroupKey((open) => (open === tag ? normalizeTag(nextTag) : open));
    onTagRename(tag, nextTag);
  };

  return (
    <div className={`budget-pie-container by-${groupBy}`}>
      <div className="budget-chart-group-by" role="group" aria-label="Group the chart by">
        {(['tag', 'account'] as const).map((option) => (
          <button
            key={option}
            type="button"
            className="budget-chart-group-by-btn"
            aria-pressed={groupBy === option}
            onClick={() => changeGroupBy(option)}
          >
            {option === 'tag' ? 'Tag' : 'Account'}
          </button>
        ))}
      </div>

      <div
        className="budget-donut-wrap"
        style={{ width: `${size}px`, maxWidth: '100%' }}
      >
        <svg className="budget-donut" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Budget allocation by ${groupBy}`}>
          {pieData.length === 0 && (
            <circle cx={center} cy={center} r={outerRadius} fill="#6b7280" />
          )}

          {pieData.map((slice) => {
            if (slice.isFullCircle) {
              return (
                <circle
                  key={slice.group?.key ?? 'unallocated'}
                  className={`budget-donut-segment ${getFaintColorClass(slice.color)}`}
                  cx={center}
                  cy={center}
                  r={(outerRadius + innerRadius) / 2}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={outerRadius - innerRadius}
                />
              );
            }

            return (
              <path
                key={slice.group?.key ?? 'unallocated'}
                className={`budget-donut-segment ${getFaintColorClass(slice.color)}`}
                d={describeDonutSlicePath(
                  center,
                  center,
                  outerRadius,
                  innerRadius,
                  slice.startAngle,
                  slice.endAngle
                )}
                fill={slice.color}
              />
            );
          })}

          <circle className="budget-donut-hole" cx={center} cy={center} r={innerRadius} />
        </svg>
        <div className="budget-donut-label-layer">
          {labelSlices.map((slice) => (
            <span
              key={`${slice.group?.key ?? 'unallocated'}-label`}
              className="budget-donut-percent-overlay"
              style={{
                fontSize: `${labelFontSize}px`,
                left: `${(slice.labelX / size) * 100}%`,
                top: `${(slice.labelY / size) * 100}%`
              }}
            >
              {Math.round(slice.percentage)}%
            </span>
          ))}
        </div>
        <div className="budget-donut-center-overlay">
          <span className="budget-donut-center-label">Total</span>
          <span className="budget-donut-center-value">{centerValue}</span>
        </div>
      </div>

      <div className="budget-pie-legend">
        {pieData.map((slice) => {
          const { group } = slice;
          const dot = (
            <span
              className={`budget-pie-legend-dot ${getFaintColorClass(slice.color)}`}
              style={{ backgroundColor: slice.color }}
            />
          );
          const amounts = [
            <span key="value" className="budget-pie-legend-value">{formatCurrency(slice.value)}</span>,
            <span key="percent" className="budget-pie-legend-percent">{Math.round(slice.percentage)}%</span>
          ];

          if (!group) {
            return (
              <div key="unallocated" className="budget-pie-legend-item">
                {dot}
                <span className="budget-pie-legend-name">{slice.name}</span>
                {amounts}
                {groupBy === 'tag' && <span className="budget-tag-actions" />}
              </div>
            );
          }

          const isTag = groupBy === 'tag';
          const isOpen = openGroupKey === group.key;
          const isEditing = isTag && editingTag === group.key;

          return (
            <div key={`${groupBy}-${group.key}`} className={`budget-pie-legend-group ${isOpen ? 'open' : ''}`}>
              <div className="budget-pie-legend-item">
                {isTag ? (
                  <label className="budget-pie-legend-color" title="Change color">
                    <input
                      type="color"
                      value={slice.color}
                      onChange={(e) => onTagColorChange(group.key, (e.target as HTMLInputElement).value)}
                      className="budget-color-input"
                      aria-label={`Color of ${slice.name}`}
                    />
                    {dot}
                  </label>
                ) : dot}

                {isEditing ? (
                  <input
                    ref={tagEditInputRef}
                    type="text"
                    className="budget-tag-edit-input budget-inline-edit-input"
                    aria-label={`New name for ${slice.name}`}
                    value={editTagValue}
                    size={Math.min(Math.max(editTagValue.length, 5), 18)}
                    onInput={(e) => setEditTagValue((e.target as HTMLInputElement).value)}
                    onBlur={() => commitTagRename(group.key)}
                    onKeyDown={(e) => {
                      // Enter commits through blur, so a rename runs once.
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      else if (e.key === 'Escape') stopTagRename();
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="budget-pie-legend-toggle"
                    aria-expanded={isOpen}
                    onClick={() => setOpenGroupKey(isOpen ? null : group.key)}
                  >
                    <span className="budget-pie-legend-name">{slice.name}</span>
                    {amounts}
                  </button>
                )}

                {isTag && (
                  <span className="budget-tag-actions">
                    <button
                      type="button"
                      className="budget-tag-action-btn"
                      aria-label={`Rename ${slice.name}`}
                      title="Rename tag"
                      onClick={() => startTagRename(group.key)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="budget-tag-action-btn budget-tag-delete-btn"
                      aria-label={`Delete all ${slice.name} items`}
                      title="Delete all items with this tag"
                      onClick={() => {
                        if (confirm(`Delete all "${slice.name}" items?`)) {
                          onTagDelete(group.key);
                        }
                      }}
                    >
                      ×
                    </button>
                  </span>
                )}
              </div>

              {isOpen && (
                <div className="budget-pie-legend-rows">
                  {group.items.map((item, index) => (
                    <div key={index} className="budget-pie-legend-row">
                      <span className="budget-pie-legend-row-name">{item.name}</span>
                      <span>{formatCurrency(item.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
