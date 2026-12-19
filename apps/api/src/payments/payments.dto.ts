import { IsInt, IsString, Length, Max, Min } from 'class-validator';

/** What Toss puts on the success address, sent back to be confirmed. */
export class ConfirmPaymentDto {
  @IsString()
  @Length(1, 200)
  paymentKey!: string;

  @IsString()
  @Length(6, 64)
  orderId!: string;

  /** Won; must equal the order's stored amount. */
  @IsInt()
  @Min(1)
  amount!: number;
}

/** A staff refund of the paid deposit, in full or in part. */
export class RefundDto {
  /** Won; at most what is left of the deposit (422 REFUND_TOO_LARGE). */
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  amount!: number;

  /** Sent to Toss as the cancel reason. */
  @IsString()
  @Length(1, 200)
  reason!: string;
}
