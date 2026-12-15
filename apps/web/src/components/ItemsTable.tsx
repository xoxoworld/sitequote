import type { VersionView } from "@sitequote/shared";
import { formatWon } from "@/lib/format";
import { Totals } from "./ItemsEditor";
import styles from "./Items.module.css";

/** A version's items as fixed content (anything past 작성중); the customer page shows the same. */
export function ItemsTable({ version }: { version: Pick<VersionView, "items" | "validUntil" | "subtotal" | "vat" | "total"> }) {
  return (
    <section className={styles.sheet} aria-label="견적 항목">
      <div className={styles.scroll}>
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
              <tr key={item.position} className={styles.row}>
                <td className={styles.cName}>{item.name}</td>
                <td className={styles.wide}>{item.spec}</td>
                <td className={styles.wide}>{item.unit}</td>
                <td className={`num ${styles.wide}`}>{item.quantity}</td>
                <td className={`num ${styles.wide}`}>{formatWon(item.unitPrice)}</td>
                <td className={`num ${styles.cAmount}`}>{formatWon(item.amount)}</td>
                <td className={styles.cNote}>{item.note}</td>
                {/* Narrow screens: one line instead of the four columns above. */}
                <td className={styles.narrow}>
                  {[item.spec, `${item.quantity} ${item.unit} × ${formatWon(item.unitPrice)}`].filter(Boolean).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.footer}>
        <p className={styles.validity}>
          <span>유효기한</span>{" "}
          <span className="tabular">{version.validUntil}</span>
        </p>
        <Totals totals={version} />
      </div>
    </section>
  );
}
