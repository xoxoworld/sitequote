import { IsInt, IsString, Length, Min } from 'class-validator';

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
