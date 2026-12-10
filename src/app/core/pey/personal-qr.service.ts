import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface PersonalQr {
  id: string;
  qrString: string;
  concept: string;
  createdAt: number;
}

@Injectable({ providedIn: 'root' })
export class PersonalQrService {
  private readonly http = inject(HttpClient);

  async getOrCreate(): Promise<PersonalQr> {
    const res = await firstValueFrom(this.http.post<{ qr: PersonalQr }>('/api/pey/qr', null));
    return res.qr;
  }
}
