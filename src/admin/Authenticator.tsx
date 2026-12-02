import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** QR compatible avec Google Authenticator, Microsoft Authenticator et les applications TOTP. */
export function AuthenticatorQr({ otpauth }: { otpauth: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(otpauth, { margin: 1, width: 220, errorCorrectionLevel: 'M' }).then((url) => {
      if (live) setSrc(url);
    }).catch(() => { if (live) setSrc(''); });
    return () => { live = false; };
  }, [otpauth]);
  if (!src) return null;
  return <img src={src} alt="Code à scanner dans l'application d'authentification" width={220} height={220} className="mx-auto rounded-lg bg-white p-2" />;
}
