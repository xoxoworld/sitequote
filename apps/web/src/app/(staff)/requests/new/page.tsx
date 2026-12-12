import styles from "../../list.module.css";
import { RequestForm } from "./RequestForm";

export default function NewRequestPage() {
  return (
    <>
      <div className={styles.head}>
        <h1>견적 요청 등록</h1>
      </div>
      <RequestForm />
    </>
  );
}
