import styles from "./PartnerBadge.module.css";

/** Marks a request a partner site (the jayeon homepage) sent, not one staff entered. */
export function PartnerBadge() {
  return <span className={styles.badge}>홈페이지 문의</span>;
}
