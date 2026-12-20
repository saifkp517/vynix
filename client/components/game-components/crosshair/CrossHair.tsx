import { CastCooldownRing } from "../hud/CastCooldownRing";
import { useGameInfoStore } from "@/hooks/useGameInfoStore";
import { useCanFire } from "@/lib/mana";
import React, {
  useImperativeHandle,
  forwardRef,
  useCallback,
  useRef,
  useState,
} from "react";

interface CrosshairRef {
  /** `killed` swaps the green hit marker for the bigger red kill marker. */
  triggerHit: (damage?: number, killed?: boolean) => void;
}

export const Crosshair = React.memo(
  forwardRef<CrosshairRef, { hidden?: boolean }>(({ hidden }, ref) => {
    const animationRef = useRef<HTMLDivElement>(null);
    // Can't cast while shielding: the crosshair dims to blue with a slash through it.
    const shieldUp = useGameInfoStore((st) => st.shieldUp);
    const canFire = useCanFire();
    const [damageTexts, setDamageTexts] = useState<
      { id: number; value: number; x: number; y: number; killed: boolean }[]
    >([]);
    const [diagonalKeys, setDiagonalKeys] = useState<{ key: number; killed: boolean }[]>([]);

    // Spawn floating text near the crosshair
    const spawnDamageText = (damage: number, killed: boolean) => {
      const id = Date.now() + Math.random();
      const angle = Math.random() * Math.PI * 2;
      const radius = 20; // distance from center in px

      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;

      setDamageTexts((prev) => [...prev, { id, value: damage, x, y, killed }]);

      // Remove after animation finishes
      setTimeout(() => {
        setDamageTexts((prev) => prev.filter((t) => t.id !== id));
      }, 800); // match CSS animation
    };

    const triggerHit = useCallback((damage: number = 10, killed: boolean = false) => {
      // Trigger crosshair animation
      if (animationRef.current) {
        animationRef.current.classList.remove("hit-animation");
        void animationRef.current.offsetWidth; // reflow
        animationRef.current.classList.add("hit-animation");
      }

      // Trigger diagonal animations in random order
      const randomKey = Date.now();
      setDiagonalKeys((prev) => [...prev, { key: randomKey, killed }]);
      setTimeout(() => {
        setDiagonalKeys((prev) => prev.filter((k) => k.key !== randomKey));
      }, killed ? 450 : 300); // match diagonal animation length

      // Spawn floating number
      spawnDamageText(damage, killed);
    }, []);

    useImperativeHandle(ref, () => ({
      triggerHit,
    }));

    return (
      <>
        <style>
          {`
            .crosshair-container {
              position: fixed;
              top: 50%;
              left: 50%;
              transform: translate(-50%, -50%);
              z-index: 1000;
              pointer-events: none;
            }

            .crosshair-line {
              position: absolute;
              background-color: #ffffff;
              box-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
            }

            .horizontal-line {
              width: 20px;
              height: 2px;
              top: 50%;
              left: 50%;
              transform: translate(-50%, -50%);
            }

            .vertical-line {
              width: 2px;
              height: 20px;
              top: 50%;
              left: 50%;
              transform: translate(-50%, -50%);
            }

            .center-dot {
              width: 2px;
              height: 2px;
              top: 50%;
              left: 50%;
              transform: translate(-50%, -50%);
              background-color: #ffffff;
              box-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
              position: absolute;
            }

            /* Floating damage numbers */
            .damage-text {
              position: absolute;
              top: 50%;
              left: 50%;
              color: #ff4444;
              font-weight: bold;
              font-size: 16px;
              text-shadow: 0 0 6px black;
              opacity: 0;
              transform: translate(-50%, -50%) scale(1);
              animation: floatUp 0.8s ease-out forwards;
            }

            @keyframes floatUp {
              0% {
                opacity: 1;
                transform: translate(-50%, -50%) scale(1);
              }
              50% {
                opacity: 1;
                transform: translate(-50%, -80%) scale(1.2);
              }
              100% {
                opacity: 0;
                transform: translate(-50%, -120%) scale(0.8);
              }
            }

            /* Diagonal hit indicators */
            .diagonal-line {
              position: absolute;
              width: 2px;
              height: 15px;
              background-color: #00ff00;
              opacity: 0;
              box-shadow: 0 0 8px #00ff00;
              top: 50%;
              left: 50%;
              transform-origin: bottom center;
            }

            .diagonal-anim {
              animation: diagonal-expand 0.25s ease-out forwards;
            }

            /* Kill marker: larger, red, slower, and a heavier floating number */
            .diagonal-kill {
              height: 26px;
              width: 3px;
              background-color: #ff2a2a;
              box-shadow: 0 0 10px #ff2a2a;
              animation-duration: 0.4s;
            }
            .damage-text.damage-kill {
              font-size: 24px;
              color: #ff2a2a;
            }

            @keyframes diagonal-expand {
              0% {
                opacity: 1;
                transform: translate(-50%, -50%) rotate(var(--rotation)) scale(0.5);
              }
              50% {
                opacity: 1;
                transform: translate(-50%, -50%) rotate(var(--rotation)) scale(1) translateY(-10px);
              }
              100% {
                opacity: 0;
                transform: translate(-50%, -50%) rotate(var(--rotation)) scale(1.2) translateY(-20px);
              }
            }
          `}
        </style>

        <div
          className="crosshair-container"
          ref={animationRef}
        >
          {/* Fireball recharge: a ring around the crosshair, visible only while recharging */}
          <CastCooldownRing
            size={46}
            stroke={3}
            style={{ position: "absolute", left: -23, top: -23 }}
          />

          {/* Main crosshair — hit markers below stay visible even when it is hidden */}
          {!hidden && (
            <div style={{ opacity: shieldUp ? 0.45 : canFire ? 1 : 0.3, transition: "opacity 120ms" }}>
              <div className="crosshair-line horizontal-line" style={shieldUp ? { backgroundColor: "#7dd3fc" } : undefined}></div>
              <div className="crosshair-line vertical-line" style={shieldUp ? { backgroundColor: "#7dd3fc" } : undefined}></div>
              <div className="center-dot"></div>
              {shieldUp && (
                <div
                  className="crosshair-line"
                  style={{ width: 28, height: 2, top: "50%", left: "50%", backgroundColor: "#ff5a5a", transform: "translate(-50%, -50%) rotate(-45deg)" }}
                />
              )}
            </div>
          )}

          {/* Floating numbers */}
          {damageTexts.map((t) => (
            <div
              key={t.id}
              className={`damage-text${t.killed ? " damage-kill" : ""}`}
              style={{
                transform: `translate(calc(-50% + ${t.x}px), calc(-50% + ${t.y}px))`,
              }}
            >
              {t.value}
            </div>
          ))}

          {/* Diagonal hit indicators (random order on each trigger) */}
          {diagonalKeys.map(({ key: k, killed }) => {
            // Pick a random rotation for each hit
            const rotations = [-45, 45, 135, 225];
            return rotations.map((rot, i) => (
              <div
                key={`${k}-${i}`}
                className={`diagonal-line diagonal-anim${killed ? " diagonal-kill" : ""}`}
                style={{ ["--rotation" as any]: `${rot}deg` }}
              />
            ));
          })}
        </div>
      </>
    );
  })
);
