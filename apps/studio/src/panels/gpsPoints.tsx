// gpsPoints.tsx — the optional GPS link (outdoor layer): 3 spots on the site plan with their real
// latitude / longitude. Phones then show a GPS dot outdoors only.
import { useState } from 'react';
import { gpsControlPoints, gpsLink, parseLatLng, projectOf, setGpsPoint, type StudioDoc } from '@campus-nav/core';

const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';

export default function GpsPoints({ doc, onEdit, onPickGps }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void; onPickGps: (index: number) => void }) {
  const p = projectOf(doc);
  const [texts, setTexts] = useState<Record<number, string>>({});
  const gps = [0, 1, 2].map((i) => p.gps[i] ?? { map: null, lat: null, lng: null });
  const points = gpsControlPoints(doc);
  const link = points ? gpsLink(points) : null;
  return (
    <>
      <section className="grid gap-2" aria-label="GPS link">
        <h2 className="font-semibold">GPS (optional)</h2>
        <p className="text-xs text-slate-500">
          Pick 3 spots far apart (corners of the site) and paste each one’s position from a map app (e.g. “12.9716, 77.5946”). Phones then show a GPS dot outdoors only.
        </p>
        {gps.map((g, i) => (
          <div key={i} className="grid grid-cols-[auto_1fr] items-center gap-2 text-xs">
            <button className={small} onClick={() => onPickGps(i)} title="Then click the spot on the map">
              {g.map ? `Spot ${i + 1}: ${g.map.x.toFixed(0)}, ${g.map.y.toFixed(0)}` : `Pick spot ${i + 1}`}
            </button>
            <input
              aria-label={`GPS position ${i + 1}`}
              className="w-full rounded border border-slate-300 px-2 py-1"
              placeholder="latitude, longitude"
              value={texts[i] ?? (g.lat !== null && g.lng !== null ? `${g.lat}, ${g.lng}` : '')}
              onChange={(e) => {
                setTexts({ ...texts, [i]: e.target.value });
                const ll = parseLatLng(e.target.value);
                onEdit(setGpsPoint(doc, i, ll ? { lat: ll.lat, lng: ll.lng } : { lat: null, lng: null }));
              }}
            />
          </div>
        ))}
        {link && !link.ok && <p className="text-xs text-red-700">{link.error}</p>}
        {link?.ok && (
          <p className="text-xs text-emerald-800" role="status">
            GPS linked. North is {link.link.northDeg.toFixed(0)}° on the drawing; the 3 spots agree to {link.link.shapeErrorM.toFixed(1)} m.
          </p>
        )}
      </section>
    </>
  );
}
