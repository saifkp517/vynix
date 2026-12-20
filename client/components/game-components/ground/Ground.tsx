// Terrain + drifting forest. forestTarget comes from useRoomStore
// (written by useArenaSocket's 'updateForest' handler); no socket import.
// The ground itself is the faceted low-poly chunk mesh in TerrainMesh.tsx,
// built from the height function shared with the server (shared/terrain.ts).
import { useFrame, useThree } from "@react-three/fiber";
import React, { Suspense, createContext, useContext, memo } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Forest } from "../forest/ForestGenerator";
import { useRoomStore } from "@/hooks/useRoomStore";
import { Sky } from "@react-three/drei";
import { Mountains } from "../elements/Mountains";
import { RainEffect } from "../elements/Rain";
import { getGraphicsLevel, getRainSettings, getDistanceScale, getFogDensityScale, getViewDistance } from "@/lib/graphicsSettings";
import { TerrainMesh, DESKTOP_TERRAIN, TOUCH_TERRAIN, scaleTerrain } from "./TerrainMesh";
import { terrainHeight } from "../../../../shared/terrain";
import Loot from "../player/Loot";
import { ComponentLoadingTracker } from "@/components/class/ComponentLoadingTracker";
import type { Vegetation } from "@/app/types/types";



// Global logger instance
const logger = ComponentLoadingTracker.getInstance();

// Enhanced logging hook
const useComponentLogger = (componentName: string) => {
  useEffect(() => {
    logger.logStatus(componentName, 'loading');

    return () => {
      logger.logStatus(componentName, 'unloaded');
    };
  }, [componentName]);

  const markLoaded = () => logger.logStatus(componentName, 'loaded');
  const markFailed = (error?: Error) => logger.logStatus(componentName, 'failed', error);

  return { markLoaded, markFailed };
};

// Loading Fallback Component
const LoadingFallback: React.FC<{ componentName: string }> = ({ componentName }) => {
  useEffect(() => {
    logger.logStatus(`${componentName} (Fallback)`, 'loading');
    return () => logger.logStatus(`${componentName} (Fallback)`, 'unloaded');
  }, [componentName]);

  return null; // Invisible fallback
};

// Error Boundary for catching component failures
class ComponentErrorBoundary extends React.Component<
  { children: React.ReactNode; componentName: string },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; componentName: string }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(_: Error) {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.logStatus(this.props.componentName, 'failed', error);
    console.error(`Component ${this.props.componentName} failed:`, error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return null; // Render nothing on error
    }

    return this.props.children;
  }
}

/** Keeps its children centred on the camera (the sky box). */
const FollowCamera: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ camera }) => ref.current?.position.copy(camera.position));
  return <group ref={ref}>{children}</group>;
};

// Ground Height Context
type GroundHeightContextType = {
  getGroundHeight: (x: number, z: number) => number;
};

interface TreePosition {
  position: [number, number, number];
  rotation: number;
  scale: number;
}

const GroundHeightContext = createContext<GroundHeightContextType | null>(null);

export const useGroundHeight = () => {
  const context = useContext(GroundHeightContext);
  if (!context) {
    throw new Error("useGroundHeight must be used within a GroundHeightProvider");
  }
  return context.getGroundHeight;
};

type GroundProps = {
  children?: React.ReactNode;
  playerCenterRef: React.RefObject<THREE.Vector3>;
  fogDistance?: number;
  vegetationPositions?: Vegetation[];
  fogColor?: string;
  addObstacleRef: (ref: THREE.Mesh | null) => void;
  removeObstacleRef: (ref: THREE.Mesh) => void;
  onAllComponentsLoaded?: () => void;
  onComponentStatusChange?: (componentName: string, status: 'loading' | 'loaded' | 'failed' | 'unloaded', details?: { loadTime?: number; error?: string }) => void;
};

// Enhanced ForestWrapper with logging
const ForestWrapper = memo(({ playerCenterRef, radius, density, getGroundHeight, addObstacleRef, removeObstacleRef, vegetationPositions }: any) => {
  const { markLoaded, markFailed } = useComponentLogger('ForestWrapper');

  useEffect(() => {
    try {
      // Simulate component initialization
      setTimeout(() => markLoaded(), 100);
    } catch (error) {
      markFailed(error as Error);
    }
  }, [markLoaded, markFailed]);

  return (
    <ComponentErrorBoundary componentName="Forest">
      <Forest
        playerCenterRef={playerCenterRef}
        vegetationPositions={vegetationPositions}
        addObstacleRef={addObstacleRef}
        removeObstacleRef={removeObstacleRef}
        getGroundHeight={getGroundHeight}
      />
    </ComponentErrorBoundary>
  );
});

// Enhanced component wrappers
const EnhancedMountains = memo(({ addObstacleRef }: { addObstacleRef: (ref: THREE.Mesh | null) => void }) => {
  const { markLoaded, markFailed } = useComponentLogger('Mountains');

  useEffect(() => {
    try {
      setTimeout(() => markLoaded(), 30);
    } catch (error) {
      markFailed(error as Error);
    }
  }, [markLoaded, markFailed]);

  return (
    <ComponentErrorBoundary componentName="Mountains">
      <Mountains addObstacleRef={addObstacleRef} />
    </ComponentErrorBoundary>
  );
});

const EnhancedSky = memo((props: any) => {
  const { markLoaded, markFailed } = useComponentLogger('Sky');

  useEffect(() => {
    try {
      setTimeout(() => markLoaded(), 20);
    } catch (error) {
      markFailed(error as Error);
    }
  }, [markLoaded, markFailed]);

  return (
    <ComponentErrorBoundary componentName="Sky">
      <Sky {...props} />
    </ComponentErrorBoundary>
  );
});

const EnhancedRainEffect = memo((props: any) => {
  const { markLoaded, markFailed } = useComponentLogger('RainEffect');

  useEffect(() => {
    try {
      setTimeout(() => markLoaded(), 40);
    } catch (error) {
      markFailed(error as Error);
    }
  }, [markLoaded, markFailed]);

  return (
    <ComponentErrorBoundary componentName="RainEffect">
      <RainEffect {...props} />
    </ComponentErrorBoundary>
  );
});

const EnhancedLoot = memo((props: any) => {
  const { markLoaded, markFailed } = useComponentLogger('Loot');

  useEffect(() => {
    try {
      setTimeout(() => markLoaded(), 10);
    } catch (error) {
      markFailed(error as Error);
    }
  }, [markLoaded, markFailed]);

  return (
    <ComponentErrorBoundary componentName="Loot">
      <Loot {...props} />
    </ComponentErrorBoundary>
  );
});

// Main Ground component implementation
const GroundBase: React.FC<GroundProps> = ({
  children,
  fogDistance = 25,
  vegetationPositions,
  fogColor = "#b9d3ea",
  addObstacleRef,
  removeObstacleRef,
  playerCenterRef,
  onAllComponentsLoaded,
  onComponentStatusChange,
}) => {

  const componentsToTrack = [
    'Ground',
    'Textures',
    'Socket Connection',
    'Ground Height Function',
    'Scene Fog',
    'Texture Processing',
    'Terrain Deformation',
    'Sky',
    'Mountains',
    'RainEffect',
    'Loot',
    'Forest', // Uncomment if ForestWrapper is used
  ];

  const statusChangeListenerId = useRef(`status-${Math.random().toString(36).slice(2)}`).current;
  const allLoadedListenerId = useRef(`all-loaded-${Math.random().toString(36).slice(2)}`).current;

  // Notify parent of component status changes
  useEffect(() => {
    if (!onComponentStatusChange) return;

    const handleStatusChange = (
      componentName: string,
      status: 'loading' | 'loaded' | 'failed' | 'unloaded',
      details: { loadTime?: number; error?: string }
    ) => {
      onComponentStatusChange(componentName, status, details);
    };

    logger.onStatusChange(statusChangeListenerId, handleStatusChange);


    return () => {
      logger.offStatusChange(statusChangeListenerId);
    };
  }, [onComponentStatusChange]);

  // Notify parent when all components are loaded
  useEffect(() => {
    if (!onAllComponentsLoaded) return;

    const checkAllLoaded = () => {
      const allLoaded = componentsToTrack.every((componentName) => {
        const status = logger.getComponentStatus(componentName);
        return status?.status === 'loaded';
      });

      if (allLoaded) {
        logger.logStatus('Ground Components', 'loaded');
        onAllComponentsLoaded();
      }
    };

    logger.onStatusChange(allLoadedListenerId, checkAllLoaded);

    return () => {
      logger.offStatusChange(allLoadedListenerId);
    };
  }, [onAllComponentsLoaded]);



  const { scene } = useThree();
  // Server-pushed via 'updateForest'; useArenaSocket writes it into the store.
  const targetPosition = useRoomStore((s) => s.forestTarget);
  const rain = useMemo(
    () => getRainSettings(getGraphicsLevel(), window.matchMedia('(pointer: coarse)').matches),
    []
  );
  const initializedRef = useRef(false);
  const isTouch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const terrainQuality = useMemo(
    () => scaleTerrain(isTouch ? TOUCH_TERRAIN : DESKTOP_TERRAIN, getDistanceScale(getGraphicsLevel())),
    [isTouch],
  );

  // Main component logging
  const { markLoaded } = useComponentLogger('Ground');


  // Ground height: the one shared function (shared/terrain.ts), so the client
  // and server always stand on exactly the same ground.
  const getGroundHeight = terrainHeight;

  const groundHeightContextValue = useMemo(() => ({
    getGroundHeight
  }), [getGroundHeight]);

  // Fog setup with logging
  useEffect(() => {
    logger.logStatus('Scene Fog', 'loading');

    try {
      // Light haze: about half faded at ~85 units, nearly gone into fog by ~170.
      scene.fog = new THREE.FogExp2(fogColor, getFogDensityScale(getGraphicsLevel()) / (fogDistance * 4));
      scene.background = new THREE.Color(fogColor);
      logger.logStatus('Scene Fog', 'loaded');
    } catch (error) {
      logger.logStatus('Scene Fog', 'failed', error as Error);
    }

    return () => {
      scene.fog = null;
      scene.background = null;
      logger.logStatus('Scene Fog', 'unloaded');
    };
  }, [scene, fogDistance, fogColor]);

  // Texture processing with logging
  useEffect(() => {
    if (initializedRef.current) return;

    logger.logStatus('Texture Processing', 'loading');


  }, []);

  const sunMeshRef = useRef<THREE.Mesh>(null);
  const sunPosition = useMemo(() => new THREE.Vector3(260, 520, 180), []);

  // Forest props
  const forestProps = useMemo(() => ({
    playerCenterRef,
    radius: 100,
    vegetationPositions: vegetationPositions,
    density: 0.01,
    types: ["banyan"],
    getGroundHeight,
    addObstacleRef,
    removeObstacleRef
  }), [getGroundHeight, addObstacleRef, removeObstacleRef]);

  // The ground counts as loaded once the chunks around the spawn point exist.
  // TerrainMesh reports that from its own mount effect, which runs before
  // this component's effects (useComponentLogger would then reset 'Ground'
  // to 'loading' and the loading overlay, which covers the touch controls,
  // would never clear). So record it in state and mark loaded from an
  // effect here instead.
  const [terrainReady, setTerrainReady] = useState(false);
  const onTerrainReady = useCallback(() => setTerrainReady(true), []);
  useEffect(() => {
    if (!terrainReady) return;
    logger.logStatus('Terrain Deformation', 'loaded');
    markLoaded();
    // markLoaded is recreated every render; run once per ready flip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainReady]);
  useEffect(() => {
    logger.logStatus('Terrain Deformation', 'loading');
    logger.logStatus('Ground Height Function', 'loaded');
  }, []);

  return (
    <GroundHeightContext.Provider value={groundHeightContextValue}>
      {/* Sky: a box that follows the camera, sized to fit inside the camera's
          view distance (its corners are sqrt(3) x its half-size away). */}
      <FollowCamera>
      <EnhancedSky
        distance={getViewDistance(getGraphicsLevel()) * 0.55}
        sunPosition={sunPosition}
        inclination={0.6}
        azimuth={0.25}
        turbidity={10}
        rayleigh={3}
        mieCoefficient={0.005}
        mieDirectionalG={0.7}
      />
      </FollowCamera>

      <EnhancedMountains addObstacleRef={addObstacleRef} />

      {/* Terrain: faceted low-poly chunks around the player */}
      <TerrainMesh playerCenterRef={playerCenterRef} quality={terrainQuality} onReady={onTerrainReady} />

      {/* Lighting */}
      <directionalLight
        position={sunPosition}
        intensity={2.2}
        castShadow
        color="#fff3dc"
      >
        <orthographicCamera attach="shadow-camera" args={[-100, 100, 100, -100, 0.1, 200]} />
      </directionalLight>

      <hemisphereLight
        args={["#e8f4ff", "#a8c48a", 0.8]}
        position={[0, 200, 0]}
      />

      

      {/* Enhanced Rain Effect */}
      <EnhancedRainEffect
        count={rain.count}
        size={0.3}
        color="#A9CCE3"
        intensity={8}
        area={rain.area}
        center={targetPosition}
        playerCenterRef={playerCenterRef}
      />

      <EnhancedLoot
        position={[0, getGroundHeight(0, 0) + 1, 0]}
        lootType="ammo"
        playerPosition={new THREE.Vector3(2, 3, 5)}
        onPickup={() => {
          console.log("Picked up ammo!");
        }}
        pickupDistance={2}
      />


      {/* Enhanced Forest */}
      {vegetationPositions ? (
        <Suspense fallback={<LoadingFallback componentName="Forest" />}>
          <ForestWrapper {...forestProps} />
        </Suspense>
      ) : (
        <LoadingFallback componentName="Forest (No Vegetation)" />
      )}


      {children}
    </GroundHeightContext.Provider>
  );
};

const Ground = memo(GroundBase);

// Export the logger for external access
export { logger as ComponentLogger };
export default Ground;