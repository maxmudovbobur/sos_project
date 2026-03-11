import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, GeoJSON, Marker, Circle, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Marker ikonkasini sozlash
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
const redIcon = new L.Icon({
    iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-red.png',
    shadowUrl: markerShadow,
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41]
});

// Xaritadan nuqta tanlash komponenti
function MapPicker({ onPick }) {
    useMapEvents({
        click(e) {
            const name = prompt("Manzil nomini kiriting:");
            if (!name) return;
            const sector = prompt("Sektorni kiriting:");
            if (!sector) return;
            const description = prompt("Tavsif:");
            
            onPick({ 
                lat: e.latlng.lat, 
                lng: e.latlng.lng, 
                name, sector, description,
                id: `SUR-${Date.now()}` 
            });
        },
    });
    return null;
}

export default function SurxonContact() {
    const [devices, setDevices] = useState([]);
    const [geoData, setGeoData] = useState(null);
    const [currentTime, setCurrentTime] = useState(new Date());
    const [isVoiceActive, setIsVoiceActive] = useState(false);
    
    const [savedLocations, setSavedLocations] = useState(() => {
        const saved = localStorage.getItem('surxonLocations');
        return saved ? JSON.parse(saved) : [
            { id: 1, name: "Termiz Border-Hub", lat: 37.2242, lng: 67.2783, sector: "Chegara", description: "Janubiy chegara zonasi", lastRecording: null },
            { id: 2, name: "Denov Trade-Terminal", lat: 38.2667, lng: 67.8944, sector: "Savdo", description: "Markaziy savdo tuguni", lastRecording: null }
        ];
    });

    const [linkedNode, setLinkedNode] = useState(() => {
        const saved = localStorage.getItem('surxonLinkedNode');
        return saved ? JSON.parse(saved) : null;
    });

    const mapRef = useRef(null);
    const socketRef = useRef(null);
    const audioContextRef = useRef(null);
    const mediaStreamRef = useRef(null);
    const processorRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);

    useEffect(() => {
        localStorage.setItem('surxonLocations', JSON.stringify(savedLocations));
    }, [savedLocations]);

    const addNewLocationManually = () => {
        const name = prompt("Yangi manzil nomi:");
        if (!name) return;
        const sector = prompt("Qurilma nomi:");
        const description = prompt("Qurilmaning ID si:");
        const center = mapRef.current ? mapRef.current.getCenter() : { lat: 37.9, lng: 67.4 };
        
        const newLoc = {
            lat: center.lat,
            lng: center.lng,
            name: name,
            sector: sector || "Noma'lum",
            description: description || "",
            id: `SUR-${Date.now()}`,
            lastRecording: null 
        };

        setSavedLocations(prev => [...prev, newLoc]);
        alert("Manzil muvaffaqiyatli qo'shildi!");
    };

    const stopAudio = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
        if (processorRef.current) { processorRef.current.disconnect(); processorRef.current = null; }
        if (mediaStreamRef.current) { mediaStreamRef.current.getTracks().forEach(track => track.stop()); mediaStreamRef.current = null; }
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') { audioContextRef.current.close(); audioContextRef.current = null; }
    };

    const startAudio = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            mediaStreamRef.current = stream;
            audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
            const source = audioContextRef.current.createMediaStreamSource(stream);
            processorRef.current = audioContextRef.current.createScriptProcessor(4096, 1, 1);
            
            processorRef.current.onaudioprocess = (e) => {
                if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
                    const inputData = e.inputBuffer.getChannelData(0);
                    const pcmData = new Int16Array(inputData.length);
                    for (let i = 0; i < inputData.length; i++) {
                        pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
                    }
                    socketRef.current.send(pcmData.buffer);
                }
            };
            source.connect(processorRef.current);
            processorRef.current.connect(audioContextRef.current.destination);

            audioChunksRef.current = [];
            const mediaRecorder = new MediaRecorder(stream);
            mediaRecorderRef.current = mediaRecorder;
            mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0) audioChunksRef.current.push(event.data);
            };
            mediaRecorder.onstop = () => {
                const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
                const reader = new FileReader();
                reader.readAsDataURL(audioBlob);
                reader.onloadend = () => {
                    const base64Audio = reader.result;
                    setSavedLocations(prev => prev.map(loc => 
                        loc.id === linkedNode?.id ? { ...loc, lastRecording: base64Audio } : loc
                    ));
                };
            };
            mediaRecorder.start();
        } catch (err) { console.error("Mikrofon xatosi."); }
    };

    const deleteRecording = (id) => {
        if(window.confirm("Ushbu suhbat yozuvini o'chirmoqchimisiz?")) {
            setSavedLocations(prev => prev.map(loc => 
                loc.id === id ? { ...loc, lastRecording: null } : loc
            ));
        }
    };

    const handleCloseConnection = () => {
        stopAudio();
        if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({ type: 'close', deviceId: linkedNode?.deviceId }));
        }
        if (mapRef.current) mapRef.current.flyTo([37.9, 67.4], 9, { duration: 1.5 });
        setLinkedNode(null);
        setIsVoiceActive(false);
        localStorage.removeItem('surxonLinkedNode');
    };

    const handleDeleteLocation = (loc) => {
        if (window.confirm(`"${loc.name}" manzilini o'chirmoqchimisiz?`)) {
            setSavedLocations(prev => prev.filter(l => l.id !== loc.id));
            if (linkedNode?.id === loc.id) handleCloseConnection();
        }
    };

    const handleEstablishLink = (location) => {
        const deviceId = devices.length > 0 ? devices[0].id : `DEV-${location.id}`; 
        const newNode = { ...location, pos: { lat: location.lat, lng: location.lng }, deviceId: deviceId };
        setLinkedNode(newNode);
        localStorage.setItem('surxonLinkedNode', JSON.stringify(newNode));
        if (mapRef.current) mapRef.current.flyTo([location.lat, location.lng], 16, { duration: 1.5 });
    };

    const toggleVoice = () => {
        if (!linkedNode) return;
        const nextState = !isVoiceActive;
        setIsVoiceActive(nextState);
        if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({ 
                type: nextState ? 'authorize' : 'close', 
                deviceId: linkedNode.deviceId,
                status: nextState ? 'start' : 'stop'
            }));
        }
        if (nextState) startAudio(); else stopAudio();
    };

    useEffect(() => {
        fetch('https://raw.githubusercontent.com/crebor-online/uzbekistan-geojson/master/uzbekistan.json')
            .then(res => res.json())
            .then(data => {
                const region = data.features.find(f => f.properties.name_uz === "Surxondaryo");
                setGeoData(region);
            });
        const ws = new WebSocket(`ws://${window.location.hostname}:80`);
        socketRef.current = ws;
        ws.onopen = () => ws.send(JSON.stringify({ type: 'frontend' }));
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => { clearInterval(timer); if (ws) ws.close(); stopAudio(); };
    }, []);

    return (
        <div className="flex h-screen bg-black text-white font-sans overflow-hidden">
            {/* XARITA QISMI */}
            <div className="w-[70%] h-full flex flex-col relative border-r border-lime-500/20">
                <div className="p-4 bg-gray-900/90 backdrop-blur-md flex justify-between items-center border-b border-lime-500/20 z-[1000]">
                    <div>
                        <h1 className="text-xl font-black text-lime-400 uppercase italic tracking-tighter">Surxon Secure Mapper</h1>
                        <p className={`text-[9px] font-mono italic ${isVoiceActive ? 'text-red-500 animate-pulse' : 'text-gray-500'}`}>
                            {isVoiceActive ? `● TRANSMITTING TO: ${linkedNode?.name}` : "SCANNING REGIONAL NODES..."}
                        </p>
                    </div>
                    <div className="text-2xl font-mono text-lime-400">{currentTime.toLocaleTimeString('uz-UZ')}</div>
                </div>

                <div className="flex-grow relative">
                    <MapContainer center={[37.9, 67.4]} zoom={9} style={{ height: '100%', background: '#050505' }} ref={mapRef} zoomControl={false}>
                        <TileLayer 
                            url="https://{s}.google.com/vt/lyrs=y,h&x={x}&y={y}&z={z}"
                            subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                            attribution='&copy; Google Maps'
                        />
                        {geoData && <GeoJSON data={geoData} style={{ color: '#82cc14', weight: 2, fillOpacity: 0.05 }} />}
                        <MapPicker onPick={(newLoc) => setSavedLocations(prev => [...prev, newLoc])} />
                        {savedLocations.map(loc => (
                            <Marker key={loc.id} position={[loc.lat, loc.lng]} icon={redIcon} />
                        ))}
                        {isVoiceActive && linkedNode && (
                            <Circle center={linkedNode.pos || [linkedNode.lat, linkedNode.lng]} radius={180} pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.3 }} />
                        )}
                    </MapContainer>
                </div>
            </div>

            {/* RO'YXAT QISMI */}
            <div className="w-[30%] bg-[#0d1108] p-6 flex flex-col gap-6">
                <div className="flex justify-between items-center border-b border-lime-500/20 pb-4">
                    <h3 className="text-lime-500 text-[10px] font-black tracking-[0.3em] uppercase italic">Saved Nodes</h3>
                    <button onClick={addNewLocationManually} className="bg-lime-500 hover:bg-lime-400 text-black w-8 h-8 rounded-full flex items-center justify-center font-bold transition-all shadow-[0_0_15px_rgba(130,204,20,0.4)]">+</button>
                </div>

                <div className="flex-grow overflow-y-auto space-y-4 custom-scrollbar pr-2">
                    {savedLocations.length === 0 ? (
                        <div className="text-center py-10 text-gray-600 italic text-xs">No active nodes.</div>
                    ) : (
                        savedLocations.map(loc => (
                            <div key={loc.id} className={`p-5 rounded-3xl border transition-all duration-500 ${linkedNode?.id === loc.id ? 'bg-lime-500/10 border-lime-500 shadow-[0_0_20px_rgba(130,204,20,0.15)]' : 'bg-black/40 border-lime-500/20'}`}>
                                <div className="flex justify-between items-start mb-4">
                                    <div onClick={() => mapRef.current.flyTo([loc.lat, loc.lng], 16)} className="cursor-pointer group">
                                        <h4 className="font-bold text-lime-400 text-sm uppercase group-hover:text-white transition-colors">{loc.name}</h4>
                                        <p className="text-[10px] text-lime-200/60 font-mono italic">{loc.sector} | {loc.description}</p>
                                    </div>
                                    <button onClick={() => handleDeleteLocation(loc)} className="text-gray-600 hover:text-red-500 p-1 transition-colors">✕</button>
                                </div>

                                {loc.lastRecording && (
                                    <div className="mb-4 bg-lime-500/5 p-2 rounded-xl border border-lime-500/10">
                                        <div className="flex justify-between items-center mb-1">
                                            <p className="text-[8px] text-lime-500 uppercase font-black">Last Transmission:</p>
                                            <button onClick={() => deleteRecording(loc.id)} className="text-[8px] text-red-500 hover:text-red-400 font-bold uppercase transition-colors">Delete</button>
                                        </div>
                                        <audio src={loc.lastRecording} controls className="w-full h-6 opacity-60 hover:opacity-100 transition-opacity" />
                                    </div>
                                )}

                                {linkedNode?.id !== loc.id ? (
                                    <button onClick={() => handleEstablishLink(loc)} className="w-full bg-lime-900/30 hover:bg-lime-600 border border-lime-500/30 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all">Establish Link</button>
                                ) : (
                                    <div className="flex gap-2">
                                        <button onClick={toggleVoice} className={`flex-grow py-3 rounded-xl text-[10px] font-black uppercase transition-all ${isVoiceActive ? 'bg-red-600 animate-pulse' : 'bg-lime-600 hover:bg-lime-500'}`}>{isVoiceActive ? 'Close Signal' : 'Voice Link'}</button>
                                        <button onClick={handleCloseConnection} className="px-4 bg-red-900/20 text-red-500 rounded-xl border border-red-500/20 text-[9px] font-black uppercase">Cut</button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>

            <style>{`
                .custom-scrollbar::-webkit-scrollbar { width: 3px; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: #82cc14; border-radius: 10px; }
                .animate-pulse { animation: pulse 1s infinite; }
                @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
                audio::-webkit-media-controls-panel { background-color: #82cc14; }
            `}</style>
        </div>
    );
}