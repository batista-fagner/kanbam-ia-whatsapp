import { CanActivate, ExecutionContext, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';

const MAX_PER_HOUR = 30;

// Chave do assistente (Grok): abre SÓ as rotas /ops. Sem GROK_OPS_KEY (mín. 32
// caracteres) no ambiente, tudo fica fechado — apagar a variável corta o acesso.
@Injectable()
export class OpsKeyGuard implements CanActivate {
  private writes: number[] = [];

  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const expected = this.config.get<string>('GROK_OPS_KEY') ?? '';
    const given = String(req.headers['x-ops-key'] ?? '');
    const hash = (v: string) => createHash('sha256').update(v).digest();
    if (expected.length < 32 || !timingSafeEqual(hash(expected), hash(given))) {
      throw new UnauthorizedException();
    }
    if (req.method !== 'GET') {
      const now = Date.now();
      this.writes = this.writes.filter((t) => now - t < 3_600_000);
      if (this.writes.length >= MAX_PER_HOUR) throw new HttpException('Limite de ações por hora atingido.', 429);
      this.writes.push(now);
    }
    return true;
  }
}
