import type { VersionView } from "@sitequote/shared";
import { formatWon } from "@/lib/format";
import { Totals } from "./ItemsEditor";
import styles from "./Items.module.css";

/** A version's items as fixed content (anything past 작성중). */
export function ItemsTable({ version }: { version: VersionView }) {
  return (
    <section className={styles.sheet} aria-label="견적 항목">
      <table className={styles.table}>
        <thead>
          <tr>
            <th className={styles.colName}>공종</th>
            <th>규격</th>
            <th className={styles.colUnit}>단위</th>
            <th className="num">수량</th>
            <th className="num">단가</th>
            <th className="num">금액</th>
            <th>비고</th>
          </tr>
        </thead>
        <tbody>
          {version.items.length === 0 && (
            <tr>
              <td colSpan={7} className="muted">
                항목이 없습니다.
              </td>
            </tr>
          )}
          {version.items.map((item) => (
            <tr key={item.position}>
              <td>{item.name}</td>
              <td>{item.spec}</td>
              <td>{item.unit}</td>
              <td className="num">{item.quantity}</td>
              <td className="num">{formatWon(item.unitPrice)}</td>
              <td className="num">{formatWon(item.amount)}</td>
              <td>{item.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={styles.footer}>
        <p className={styles.validity}>
          <span>유효기한</span> <span className="tabular">{version.validUntil}</span>
        </p>
        <Totals totals={version} />
      </div>
    </section>
  );
}
