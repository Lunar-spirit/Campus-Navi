// PhoneCode.tsx — "Continue on your phone": the chosen route as a QR code (kiosk). Black on white in every look,
// so phone cameras read it.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function PhoneCode({ link }: { link: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    let alive = true;
    void QRCode.toString(link, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 }).then((s) => alive && setSvg(s));
    return () => {
      alive = false;
    };
  }, [link]);
  return (
    <div className="flex items-center gap-[var(--gap)] rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] p-[var(--gap)]" data-testid="phone-code" data-link={link}>
      <div className="h-28 w-28 shrink-0 overflow-hidden rounded-lg bg-white [&_svg]:h-full [&_svg]:w-full" role="img" aria-label="QR code with this route" dangerouslySetInnerHTML={{ __html: svg }} />
      <div>
        <p className="text-base font-bold">Continue on your phone</p>
        <p className="text-sm">Point your phone’s camera at the code. No app needed.</p>
      </div>
    </div>
  );
}
