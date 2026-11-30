interface SparklineProps {
  values: number[];
  label: string;
  width?: number;
  height?: number;
}

// A small line of values over time, scaled to its own maximum.
const Sparkline: React.FC<SparklineProps> = ({
  values,
  label,
  width = 120,
  height = 28,
}) => {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  const points = values
    .map(
      (value, i) =>
        `${(i * step).toFixed(1)},${(
          height -
          2 -
          (value / max) * (height - 4)
        ).toFixed(1)}`
    )
    .join(" ");

  return (
    <svg width={width} height={height} role="img" aria-label={label}>
      <title>{label}</title>
      <polyline
        points={points}
        fill="none"
        stroke="#D53F8C"
        strokeWidth="1.5"
      />
    </svg>
  );
};

export default Sparkline;
