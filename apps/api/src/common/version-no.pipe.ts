import {
  BadRequestException,
  Injectable,
  NotFoundException,
  type PipeTransform,
} from '@nestjs/common';

const MAX_INT32 = 2_147_483_647;

/** A version or change number in a path: digits only (else 400); beyond any stored one → 404. */
@Injectable()
export class VersionNoPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    if (!/^\d+$/.test(value)) {
      throw new BadRequestException('Must be a positive integer');
    }
    const no = Number(value);
    if (no < 1 || no > MAX_INT32) throw new NotFoundException();
    return no;
  }
}
