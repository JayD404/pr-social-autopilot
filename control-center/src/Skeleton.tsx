export default function Skeleton({ label, count = 1 }: { label: string; count?: number }) {
  return <div className="loadingGrid" role="status">
    <span className="sr-only">{label}</span>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="loadingCard" aria-hidden="true">
        <i /><i /><i /><i />
      </div>
    ))}
  </div>
}
