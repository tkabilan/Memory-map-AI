import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { geoContains, geoEquirectangular, geoGraticule10, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import worldData from 'world-atlas/countries-110m.json';
import { Compass, Minus, Pause, Play, Plus, RotateCcw } from 'lucide-react';
import type { GeoLocation, MemoryItem, NearbyPlace } from '../types/memorymap';

interface OrbitalGlobeProps {
  locations: GeoLocation[];
  memories: MemoryItem[];
  nearbyPlaces: NearbyPlace[];
  selectedLocation: GeoLocation | null;
  userLocation: { lat: number; lng: number } | null;
  theme: 'dark' | 'light';
  onSelectLocation: (loc: GeoLocation) => void;
  onSelectCoordinate: (lat: number, lng: number) => void;
}

interface CountryFeature {
  type: 'Feature';
  id?: string | number;
  properties?: { name?: string };
  geometry: GeoJSON.Geometry;
}

interface MarkerUserData {
  kind: 'saved' | 'memory' | 'nearby' | 'selected' | 'gps';
  label: string;
  lat: number;
  lng: number;
  loc?: GeoLocation;
}

const GLOBE_RADIUS = 2;

function latLngToVector3(lat: number, lng: number, radius = GLOBE_RADIUS): THREE.Vector3 {
  const phi = ((lng + 180) * Math.PI) / 180;
  const theta = ((90 - lat) * Math.PI) / 180;
  const x = -radius * Math.cos(phi) * Math.sin(theta);
  const y = radius * Math.cos(theta);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  return new THREE.Vector3(x, y, z);
}

function vector3ToLatLng(pt: THREE.Vector3): { lat: number; lng: number } {
  const r = pt.length() || GLOBE_RADIUS;
  const lat = 90 - (Math.acos(Math.max(-1, Math.min(1, pt.y / r))) * 180) / Math.PI;
  let phi = Math.atan2(pt.z, -pt.x);
  if (phi < 0) phi += Math.PI * 2;
  const lng = (phi * 180) / Math.PI - 180;
  return { lat, lng };
}

function detectSoftwareRenderer(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl =
      (probe.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (probe.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Microsoft Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function buildEarthTextures(
  countries: CountryFeature[],
  theme: 'dark' | 'light',
  highRes: boolean
): { mapTex: THREE.CanvasTexture; roughnessTex: THREE.CanvasTexture } {
  const w = highRes ? 2048 : 1024;
  const h = highRes ? 1024 : 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const ctx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d')!;

  const projection = geoEquirectangular().fitSize([w, h], { type: 'Sphere' });
  const pathAlbedo = geoPath(projection, ctx);
  const pathRough = geoPath(projection, rCtx);
  const graticule = geoGraticule10();

  // Ocean base
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  if (theme === 'dark') {
    oceanGrad.addColorStop(0, '#0E2442');
    oceanGrad.addColorStop(0.18, '#081830');
    oceanGrad.addColorStop(0.5, '#071427');
    oceanGrad.addColorStop(0.82, '#081830');
    oceanGrad.addColorStop(1, '#0F2544');
  } else {
    oceanGrad.addColorStop(0, '#D6EEFF');
    oceanGrad.addColorStop(0.2, '#7AC2F0');
    oceanGrad.addColorStop(0.5, '#3E97D8');
    oceanGrad.addColorStop(0.8, '#7AC2F0');
    oceanGrad.addColorStop(1, '#D6EEFF');
  }
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  // Glossy ocean in roughness map (darker = smoother/more specular)
  rCtx.fillStyle = '#525252';
  rCtx.fillRect(0, 0, w, h);

  // Subtle lat/lng grid lines
  ctx.beginPath();
  pathAlbedo(graticule);
  ctx.strokeStyle =
    theme === 'dark' ? 'rgba(67, 139, 255, 0.14)' : 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = highRes ? 0.9 : 0.6;
  ctx.stroke();

  // Equator highlight
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.strokeStyle =
    theme === 'dark' ? 'rgba(32, 217, 194, 0.26)' : 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = highRes ? 1.4 : 1;
  ctx.stroke();

  // Landmasses
  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const name = c.properties?.name || '';
    const isPolar = /Antarctica|Greenland/i.test(name);

    ctx.beginPath();
    pathAlbedo(c as never);
    if (theme === 'dark') {
      ctx.fillStyle = isPolar ? '#233A5A' : i % 3 === 0 ? '#183754' : i % 3 === 1 ? '#1C3F59' : '#15314C';
      ctx.strokeStyle = 'rgba(32, 217, 194, 0.42)';
    } else {
      ctx.fillStyle = isPolar ? '#F1F5F9' : i % 3 === 0 ? '#DCE8D2' : i % 3 === 1 ? '#E6EBD9' : '#D2E2C9';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
    }
    ctx.lineWidth = highRes ? 1.15 : 0.75;
    ctx.fill();
    ctx.stroke();

    // Land stays matte in roughness map
    rCtx.beginPath();
    pathRough(c as never);
    rCtx.fillStyle = '#E0E0E0';
    rCtx.fill();
  }

  const mapTex = new THREE.CanvasTexture(albedoCanvas);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.wrapS = THREE.RepeatWrapping;
  mapTex.wrapT = THREE.ClampToEdgeWrapping;
  mapTex.needsUpdate = true;

  const roughnessTex = new THREE.CanvasTexture(roughCanvas);
  roughnessTex.wrapS = THREE.RepeatWrapping;
  roughnessTex.wrapT = THREE.ClampToEdgeWrapping;
  roughnessTex.needsUpdate = true;

  return { mapTex, roughnessTex };
}

export function OrbitalGlobe({
  locations,
  memories,
  nearbyPlaces,
  selectedLocation,
  userLocation,
  theme,
  onSelectLocation,
  onSelectCoordinate,
}: OrbitalGlobeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isAutoRotate, setIsAutoRotate] = useState(!selectedLocation);
  const [hoveredInfo, setHoveredInfo] = useState<{
    label: string;
    coords?: string;
  } | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const isAutoRotateRef = useRef(isAutoRotate);
  isAutoRotateRef.current = isAutoRotate;

  const onSelectLocationRef = useRef(onSelectLocation);
  onSelectLocationRef.current = onSelectLocation;
  const onSelectCoordinateRef = useRef(onSelectCoordinate);
  onSelectCoordinateRef.current = onSelectCoordinate;

  const sceneRefs = useRef<{
    camera?: THREE.PerspectiveCamera;
    controls?: OrbitControls;
    earthMesh?: THREE.Mesh;
    markersGroup?: THREE.Group;
    arcsGroup?: THREE.Group;
    pulseRing?: THREE.Mesh;
    flyTarget?: THREE.Vector3 | null;
    textures?: { mapTex: THREE.CanvasTexture; roughnessTex: THREE.CanvasTexture };
  }>({});

  const countries = useMemo(() => {
    const topo = worldData as unknown as {
      type: 'Topology';
      objects: { countries: Parameters<typeof feature>[1] };
    };
    const geo = feature(topo as never, topo.objects.countries) as unknown as {
      features: CountryFeature[];
    };
    return geo.features || [];
  }, []);

  // Initialize Three.js WebGL scene
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareRenderer();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 300);
    const maxDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    renderer.setPixelRatio(maxDpr);
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    const initialVec = selectedLocation
      ? latLngToVector3(selectedLocation.lat, selectedLocation.lng, 5.2)
      : latLngToVector3(24, 14, 6.2);
    camera.position.copy(initialVec);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 2.65;
    controls.maxDistance = 10.5;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.8;

    // Lighting
    const ambient = new THREE.AmbientLight(0xdbeafe, theme === 'dark' ? 1.15 : 1.5);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, theme === 'dark' ? 2.1 : 1.9);
    keyLight.position.set(8, 5, 7);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x20d9c2, theme === 'dark' ? 0.9 : 0.45);
    rimLight.position.set(-8, -3, -6);
    scene.add(rimLight);

    // Stars (subtle cosmic backdrop in dark mode)
    let starPoints: THREE.Points | null = null;
    const starCount = isSoftwareGl ? 320 : 1200;
    const starGeo = new THREE.BufferGeometry();
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 24 + Math.random() * 20;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPos[i * 3 + 2] = r * Math.cos(phi);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: theme === 'dark' ? 0xcbd5e1 : 0x64748b,
      size: theme === 'dark' ? 0.08 : 0.05,
      transparent: true,
      opacity: theme === 'dark' ? 0.72 : 0.25,
      sizeAttenuation: true,
    });
    starPoints = new THREE.Points(starGeo, starMat);
    scene.add(starPoints);

    // Earth Globe
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, isSoftwareGl ? 48 : 80, isSoftwareGl ? 32 : 56);
    const textures = buildEarthTextures(countries, theme, !isSoftwareGl);
    textures.mapTex.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
    const earthMat = new THREE.MeshStandardMaterial({
      map: textures.mapTex,
      roughnessMap: textures.roughnessTex,
      roughness: 0.75,
      metalness: 0.08,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    scene.add(earthMesh);

    // Fresnel Atmosphere Rim Shader
    const atmoGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.065, 64, 48);
    const atmoMat = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vNormal;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        uniform vec3 glowColor;
        uniform float intensityScale;
        void main() {
          float intensity = pow(0.68 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.2);
          gl_FragColor = vec4(glowColor, 1.0) * intensity * intensityScale;
        }
      `,
      uniforms: {
        glowColor: { value: new THREE.Color(theme === 'dark' ? '#20D9C2' : '#438BFF') },
        intensityScale: { value: theme === 'dark' ? 1.15 : 0.75 },
      },
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    scene.add(atmoMesh);

    // Subtle Orbital Telemetry Ring
    const orbitGeo = new THREE.TorusGeometry(GLOBE_RADIUS * 1.14, 0.0045, 8, 128);
    const orbitMat = new THREE.MeshBasicMaterial({
      color: 0x438bff,
      transparent: true,
      opacity: theme === 'dark' ? 0.28 : 0.16,
    });
    const orbitRing = new THREE.Mesh(orbitGeo, orbitMat);
    orbitRing.rotation.x = Math.PI / 2 - 0.14;
    orbitRing.rotation.y = 0.22;
    scene.add(orbitRing);

    const markersGroup = new THREE.Group();
    const arcsGroup = new THREE.Group();
    scene.add(arcsGroup);
    scene.add(markersGroup);

    sceneRefs.current = {
      camera,
      controls,
      earthMesh,
      markersGroup,
      arcsGroup,
      textures,
      flyTarget: null,
    };

    // Context Loss Handling
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };
    const handleContextRestored = () => {
      setWebglUnavailable(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // Pointer Interaction (click vs drag + hover readout)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let pointerDown = false;
    let lastHoverTs = 0;

    const getNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDown = true;
      downX = e.clientX;
      downY = e.clientY;
      sceneRefs.current.flyTarget = null;
      if (isAutoRotateRef.current) {
        setIsAutoRotate(false);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (pointerDown) return;
      const now = performance.now();
      if (now - lastHoverTs < 45) return;
      lastHoverTs = now;

      getNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);

      const markerHits = raycaster.intersectObjects(markersGroup.children, true);
      if (markerHits.length > 0) {
        let obj: THREE.Object3D | null = markerHits[0].object;
        while (obj && !obj.userData?.kind) obj = obj.parent;
        if (obj?.userData?.kind) {
          const ud = obj.userData as MarkerUserData;
          renderer.domElement.style.cursor = 'pointer';
          setHoveredInfo({
            label: ud.label,
            coords: `${ud.lat.toFixed(2)}°, ${ud.lng.toFixed(2)}°`,
          });
          return;
        }
      }

      const earthHits = raycaster.intersectObject(earthMesh, false);
      if (earthHits.length > 0) {
        renderer.domElement.style.cursor = 'crosshair';
        const { lat, lng } = vector3ToLatLng(earthHits[0].point);
        const found = countries.find((c) => geoContains(c as never, [lng, lat]));
        setHoveredInfo({
          label: found?.properties?.name || 'Ocean / International Waters',
          coords: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`,
        });
      } else {
        renderer.domElement.style.cursor = 'grab';
        setHoveredInfo(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDown) return;
      pointerDown = false;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 5) return;

      getNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);

      // 1. Check markers first
      const markerHits = raycaster.intersectObjects(markersGroup.children, true);
      if (markerHits.length > 0) {
        let obj: THREE.Object3D | null = markerHits[0].object;
        while (obj && !obj.userData?.kind) obj = obj.parent;
        const ud = obj?.userData as MarkerUserData | undefined;
        if (ud?.loc) {
          onSelectLocationRef.current(ud.loc);
          return;
        }
        if (ud) {
          onSelectCoordinateRef.current(ud.lat, ud.lng);
          return;
        }
      }

      // 2. Otherwise click coordinate on Earth sphere
      const earthHits = raycaster.intersectObject(earthMesh, false);
      if (earthHits.length > 0) {
        const { lat, lng } = vector3ToLatLng(earthHits[0].point);
        onSelectCoordinateRef.current(lat, lng);
      }
    };

    const onPointerLeave = () => {
      pointerDown = false;
      setHoveredInfo(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    // ResizeObserver for crisp viewport sizing
    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // Render loop
    let rafId = 0;
    let prevTime = performance.now();
    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;

      // Smooth damped fly-to target
      if (sceneRefs.current.flyTarget) {
        camera.position.lerp(sceneRefs.current.flyTarget, 1 - Math.exp(-5 * dt));
        if (camera.position.distanceTo(sceneRefs.current.flyTarget) < 0.04) {
          sceneRefs.current.flyTarget = null;
        }
      } else if (isAutoRotateRef.current && !pointerDown) {
        // Rotate camera gently around Y axis
        const speed = 0.14 * dt;
        const x = camera.position.x;
        const z = camera.position.z;
        camera.position.x = x * Math.cos(speed) - z * Math.sin(speed);
        camera.position.z = x * Math.sin(speed) + z * Math.cos(speed);
      }

      // Pulse active halo
      if (sceneRefs.current.pulseRing) {
        const s = 1 + 0.35 * Math.sin(now * 0.0045);
        sceneRefs.current.pulseRing.scale.set(s, s, 1);
      }

      if (starPoints) {
        starPoints.rotation.y += dt * 0.008;
      }

      controls.update();
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      controls.dispose();
      textures.mapTex.dispose();
      textures.roughnessTex.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      orbitGeo.dispose();
      orbitMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRefs.current = {};
    };
  }, [countries, theme]);

  // Smooth fly-to whenever selectedLocation changes
  useEffect(() => {
    if (!selectedLocation || !sceneRefs.current.camera) return;
    const dist = Math.max(3.2, Math.min(5.6, sceneRefs.current.camera.position.length() || 4.8));
    sceneRefs.current.flyTarget = latLngToVector3(selectedLocation.lat, selectedLocation.lng, dist);
    setIsAutoRotate(false);
  }, [selectedLocation?.id, selectedLocation?.lat, selectedLocation?.lng]);

  // Rebuild 3D markers & great-circle memory arcs whenever data changes
  useEffect(() => {
    const markersGroup = sceneRefs.current.markersGroup;
    const arcsGroup = sceneRefs.current.arcsGroup;
    if (!markersGroup || !arcsGroup) return;

    const clearGroup = (group: THREE.Group) => {
      while (group.children.length > 0) {
        const child = group.children[0];
        child.traverse((node) => {
          if ((node as THREE.Mesh).geometry) (node as THREE.Mesh).geometry.dispose();
          const mat = (node as THREE.Mesh).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        });
        group.remove(child);
      }
    };

    clearGroup(markersGroup);
    clearGroup(arcsGroup);
    sceneRefs.current.pulseRing = undefined;

    const upVec = new THREE.Vector3(0, 0, 1);

    const addBeacon = (
      lat: number,
      lng: number,
      colorHex: number,
      height: number,
      radius: number,
      userData: MarkerUserData,
      isDiamond = false,
      addHalo = false
    ) => {
      const surfacePos = latLngToVector3(lat, lng, GLOBE_RADIUS + 0.008);
      const normal = surfacePos.clone().normalize();
      const tipPos = latLngToVector3(lat, lng, GLOBE_RADIUS + height);

      const holder = new THREE.Group();
      holder.userData = userData;

      // Vertical stem
      const stemGeo = new THREE.CylinderGeometry(radius * 0.25, radius * 0.25, height, 8);
      const stemMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.78,
      });
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.copy(surfacePos.clone().lerp(tipPos, 0.5));
      stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
      holder.add(stem);

      // Head sphere or diamond octahedron
      const headGeo = isDiamond
        ? new THREE.OctahedronGeometry(radius * 1.25, 0)
        : new THREE.SphereGeometry(radius, 16, 16);
      const headMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.55,
        roughness: 0.25,
      });
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.copy(tipPos);
      holder.add(head);

      // Surface ring
      const ringGeo = new THREE.RingGeometry(radius * 0.9, radius * 1.45, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.75,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.copy(surfacePos);
      ring.quaternion.setFromUnitVectors(upVec, normal);
      holder.add(ring);

      if (addHalo) {
        const haloGeo = new THREE.RingGeometry(radius * 1.8, radius * 2.4, 32);
        const haloMat = new THREE.MeshBasicMaterial({
          color: colorHex,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.45,
        });
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.position.copy(latLngToVector3(lat, lng, GLOBE_RADIUS + 0.012));
        halo.quaternion.setFromUnitVectors(upVec, normal);
        holder.add(halo);
        sceneRefs.current.pulseRing = halo;
      }

      markersGroup.add(holder);
    };

    // Saved Locations (Mint)
    for (const loc of locations) {
      const isSelected = selectedLocation?.id === loc.id;
      addBeacon(
        loc.lat,
        loc.lng,
        0x20d9c2,
        isSelected ? 0.14 : 0.08,
        isSelected ? 0.036 : 0.025,
        {
          kind: 'saved',
          label: loc.name,
          lat: loc.lat,
          lng: loc.lng,
          loc,
        },
        false,
        isSelected
      );
    }

    // Active Selected Location (if not already in savedLocations)
    if (selectedLocation && !locations.some((l) => l.id === selectedLocation.id)) {
      addBeacon(
        selectedLocation.lat,
        selectedLocation.lng,
        0x20d9c2,
        0.15,
        0.038,
        {
          kind: 'selected',
          label: selectedLocation.name,
          lat: selectedLocation.lat,
          lng: selectedLocation.lng,
          loc: selectedLocation,
        },
        false,
        true
      );
    }

    // Nearby Places (Teal smaller pins)
    for (const place of nearbyPlaces) {
      addBeacon(place.lat, place.lng, 0x38bdf8, 0.05, 0.018, {
        kind: 'nearby',
        label: `${place.name} (${place.category})`,
        lat: place.lat,
        lng: place.lng,
        loc: {
          id: place.id,
          name: place.name,
          country: selectedLocation?.country || 'World',
          region: place.category,
          category: place.category,
          zoomHint: 15,
          lat: place.lat,
          lng: place.lng,
          description: place.description,
          imageUrl: place.imageUrl,
          sourceUrl: place.sourceUrl,
        },
      });
    }

    // Personal Memories (Gold octahedron gems)
    for (const mem of memories) {
      addBeacon(
        mem.lat,
        mem.lng,
        0xd6b875,
        0.11,
        0.028,
        {
          kind: 'memory',
          label: `Memory: ${mem.title}`,
          lat: mem.lat,
          lng: mem.lng,
          loc: {
            id: mem.id,
            name: mem.locationName,
            country: mem.country,
            region: mem.locationName,
            category: 'Personal Memory',
            zoomHint: 15,
            lat: mem.lat,
            lng: mem.lng,
            description: mem.story,
            imageUrl: mem.attachments.find((a) => a.kind === 'photo')?.dataUrl,
          },
        },
        true
      );
    }

    // Live GPS Beacon (Cobalt)
    if (userLocation) {
      addBeacon(
        userLocation.lat,
        userLocation.lng,
        0x438bff,
        0.13,
        0.034,
        {
          kind: 'gps',
          label: 'Your Live GPS Location',
          lat: userLocation.lat,
          lng: userLocation.lng,
        },
        false,
        !selectedLocation
      );
    }

    // 3D Great-Circle Memory Arcs
    for (let i = 0; i < memories.length - 1; i++) {
      const start = latLngToVector3(memories[i].lat, memories[i].lng, GLOBE_RADIUS + 0.015);
      const end = latLngToVector3(memories[i + 1].lat, memories[i + 1].lng, GLOBE_RADIUS + 0.015);
      const dist = start.distanceTo(end);
      if (dist < 0.02) continue;
      const mid = start
        .clone()
        .add(end)
        .multiplyScalar(0.5)
        .normalize()
        .multiplyScalar(GLOBE_RADIUS + Math.min(0.85, dist * 0.35 + 0.08));
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const arcGeo = new THREE.TubeGeometry(curve, 36, 0.007, 6, false);
      const arcMat = new THREE.MeshBasicMaterial({
        color: 0xd6b875,
        transparent: true,
        opacity: 0.72,
      });
      arcsGroup.add(new THREE.Mesh(arcGeo, arcMat));
    }
  }, [locations, memories, nearbyPlaces, selectedLocation, userLocation]);

  const adjustZoom = (factor: number) => {
    const cam = sceneRefs.current.camera;
    if (!cam) return;
    const len = cam.position.length();
    const nextLen = Math.max(2.65, Math.min(10.5, len * factor));
    cam.position.setLength(nextLen);
  };

  const resetGlobeView = () => {
    const cam = sceneRefs.current.camera;
    if (!cam) return;
    sceneRefs.current.flyTarget = latLngToVector3(24, 14, 6.2);
    setIsAutoRotate(true);
  };

  if (webglUnavailable) {
    return (
      <div className="relative w-full h-full flex items-center justify-center bg-slate-100 dark:bg-[#080E1C] p-6">
        <div className="max-w-sm text-center space-y-3 p-6 rounded-2xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-white/10 shadow-xl">
          <Compass className="w-8 h-8 text-[#20D9C2] mx-auto" />
          <h3 className="font-display text-sm font-semibold">3D Globe Renderer Unavailable</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Hardware WebGL acceleration is disabled or unavailable in this browser tab. Switch to the interactive Google Map view to continue exploring.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none ${
        theme === 'dark'
          ? 'bg-[radial-gradient(circle_at_center,#10213D_0%,#080E1C_72%,#050912_100%)]'
          : 'bg-[radial-gradient(circle_at_center,#EFF6FF_0%,#E2E8F0_80%)]'
      }`}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Hovered Country / Pin HUD (solid surface, zero backdrop-blur over WebGL) */}
      {hoveredInfo && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/80 shadow-lg text-xs flex items-center gap-2">
          <span className="font-medium text-slate-900 dark:text-slate-100">
            {hoveredInfo.label}
          </span>
          {hoveredInfo.coords && (
            <span className="font-mono text-[11px] text-[#20D9C2] tabular-nums">
              {hoveredInfo.coords}
            </span>
          )}
        </div>
      )}

      {/* 3D Globe Controls (no backdrop-blur over WebGL canvas) */}
      <div className="absolute bottom-5 right-4 flex items-center gap-1 p-1 rounded-xl bg-white/95 dark:bg-[#0B1426]/95 border border-slate-200 dark:border-slate-700/80 shadow-lg text-xs">
        <button
          type="button"
          onClick={() => adjustZoom(0.82)}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Zoom in 3D globe"
          title="Zoom in"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => adjustZoom(1.22)}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Zoom out 3D globe"
          title="Zoom out"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={resetGlobeView}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Reset globe view"
          title="Reset orbit"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <span className="h-4 w-px bg-slate-200 dark:bg-slate-700/60" />
        <button
          type="button"
          onClick={() => setIsAutoRotate((v) => !v)}
          className="px-2.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 font-medium"
        >
          {isAutoRotate ? (
            <>
              <Pause className="w-3 h-3 text-[#20D9C2]" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3 text-[#20D9C2]" />
              <span>Orbit</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
