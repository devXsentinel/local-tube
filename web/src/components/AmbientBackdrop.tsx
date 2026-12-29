import React from 'react';

export const AmbientBackdrop: React.FC = () => (
  <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
    <div className="absolute -top-44 left-1/2 -translate-x-1/2 w-[820px] h-[520px] rounded-full bg-[radial-gradient(circle,rgba(244,63,94,0.34),rgba(190,18,60,0.14)_48%,transparent_75%)] blur-[110px]" />
    <div className="absolute top-[34%] -left-36 w-[560px] h-[560px] rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.22),rgba(59,130,246,0.1)_60%,transparent_78%)] blur-[110px]" />
    <div className="absolute -bottom-36 -right-28 w-[640px] h-[560px] rounded-full bg-[radial-gradient(circle,rgba(168,85,247,0.22),rgba(236,72,153,0.12)_55%,transparent_78%)] blur-[115px]" />
  </div>
);
