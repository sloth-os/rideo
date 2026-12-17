import {
  type Automation,
  clampParam,
  curveMean,
  fromUnit,
  type NumberParam,
  type ParamSpec,
  type ParamValue,
  toUnit,
} from '@rideo/shared';
import { Activity } from 'lucide-react';
import { Button, cx, Select } from '../../components/ui';

/** Steps of a slider: 0–1000 along the parameter's scale. */
const STEPS = 1000;

const isCurve = (v: unknown): v is Automation =>
  !!v && typeof v === 'object' && Array.isArray((v as Automation).points);

/** A value as people read it: whole numbers for big ones, a few decimals for small ones, and the unit. */
export function formatValue(spec: NumberParam, v: number): string {
  const abs = Math.abs(v);
  const text = spec.integer || abs >= 100 ? String(Math.round(v)) : abs >= 10 ? v.toFixed(1) : v.toFixed(2);
  return spec.unit ? `${text} ${spec.unit}` : text;
}

/**
 * A control made from the parameter table (docs/design/sound-design.md#the-sound-document): a slider on the
 * parameter's scale (logarithmic for frequencies and rates) with its value; a curve (automation or a performance) shows
 * its range and can be flattened to its mean.
 */
export function NumberControl({
  spec,
  value,
  onChange,
  label,
}: {
  spec: NumberParam;
  value: ParamValue | undefined;
  onChange: (v: ParamValue) => void;
  label?: string;
}) {
  const v = value ?? spec.default;
  if (isCurve(v)) {
    const vs = v.points.map((p) => p.v);
    return (
      <div className="space-y-1" data-testid={`param-${spec.key}`} data-curve={v.points.length}>
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span className="text-muted">{label ?? spec.label}</span>
          <span className="flex items-center gap-1 text-info">
            <Activity className="size-3" /> curve {formatValue(spec, Math.min(...vs))}–
            {formatValue(spec, Math.max(...vs))}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-[11px]"
          onClick={() => onChange(clampParam(spec, curveMean(v)))}
          data-testid={`param-${spec.key}-flatten`}
        >
          Flatten to its mean
        </Button>
      </div>
    );
  }
  const n = v as number;
  return (
    <label className="block space-y-1" data-testid={`param-${spec.key}`}>
      <span className="flex items-center justify-between gap-2 text-[12px]">
        <span className="text-muted">{label ?? spec.label}</span>
        <span className="tabular" data-testid={`param-${spec.key}-value`}>
          {formatValue(spec, n)}
        </span>
      </span>
      <input
        type="range"
        min={0}
        max={STEPS}
        step={1}
        value={Math.round(toUnit(spec, n) * STEPS)}
        onChange={(e) => onChange(fromUnit(spec, Number(e.target.value) / STEPS))}
        className="w-full accent-[var(--color-accent)]"
        aria-label={label ?? spec.label}
        data-testid={`param-${spec.key}-range`}
      />
    </label>
  );
}

export function EnumControl({
  spec,
  value,
  onChange,
}: {
  spec: Extract<ParamSpec, { kind: 'enum' }>;
  value: string | undefined;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1" data-testid={`param-${spec.key}`}>
      <span className="text-[12px] text-muted">{spec.label}</span>
      <Select
        value={value ?? spec.default}
        onChange={(e) => onChange(e.target.value)}
        aria-label={spec.label}
      >
        {spec.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Any parameter of the table. */
export function ParamControl({
  spec,
  value,
  onChange,
  className,
}: {
  spec: ParamSpec;
  value: unknown;
  onChange: (v: ParamValue | string) => void;
  className?: string;
}) {
  return (
    <div className={cx('min-w-0', className)}>
      {spec.kind === 'enum' ? (
        <EnumControl spec={spec} value={value as string | undefined} onChange={onChange} />
      ) : (
        <NumberControl spec={spec} value={value as ParamValue | undefined} onChange={onChange} />
      )}
    </div>
  );
}
