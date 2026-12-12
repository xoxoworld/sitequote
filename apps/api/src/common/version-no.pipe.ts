import {
  BadRequestException,
  Injectable,
  NotFoundException,
  type PipeTransform,
} from '@nestjs/common';

const MAX_INT32 = 2_147_483_647;

/** A version number in a path: digits only (else 400); beyond any stored version → 404. */
@Injectable()
export class VersionNoPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    if (!/^\d+$/.test(value)) {
      throw new BadRequestException(
        'Version number must be a positive integer',
      );
    }
    const no = Number(value);
    if (no < 1 || no > MAX_INT32) throw new NotFoundException();
    return no;
  }
}
