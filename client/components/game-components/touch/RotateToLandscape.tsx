// Full-screen "rotate your phone" blocker, shown only in portrait. Rendered on
// touch devices only (the parent checks useIsTouch).
import React, { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';

const RotateToLandscape: React.FC = () => {
  const [portrait, setPortrait] = useState(false);

  useEffect(() => {
    const mql = window.matchMedia('(orientation: portrait)');
    const update = () => setPortrait(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);

  if (!portrait) return null;

  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-4 bg-moon-night font-sans text-moon-white">
      <RotateCw size={48} className="text-moon-ember" />
      <p className="text-lg font-medium">Rotate your device to landscape</p>
    </div>
  );
};

export default RotateToLandscape;
