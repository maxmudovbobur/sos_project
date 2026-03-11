import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, GeoJSON, Marker, Circle, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Marker ikonkasini sozlash
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
const greenIcon = new L.Icon({
    iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
    shadowUrl: markerShadow,
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41]
});

// Navoiy uchun default qurilmalar
const navoiySectors = [
    { id: 1, name: "Navoiy Mining-Hub", lat: 40.1039, lng: 65.3739, address: "Navoiy sh., NKMK Bosh boshqarmasi" },
    { id: 2, name: "Zarafshon Gold-Node", lat: 41.5714, lng: 64.2128, address: "Zarafshon sh., 2-Gidrometallurgiya zavodi" },
    { id: 3, name: "Uchquduq Uranium-Unit", lat: 42.1556, lng: 63.5539, address: "Uchquduq sh., Shimoliy kon boshqarmasi" },
    { id: 4, name: "Karmana Power-Grid", lat: 40.1333, lng: 65.3667, address: "Karmana tumani, Navoiy IES hududi" },
    { id: 5, name: "Nurota Quartz-Sector", lat: 40.5667, lng: 65.6833, address: "Nurota tumani, Marmar konlari" },
    { id: 6, name: "Qiziltepa Agro-Node", lat: 40.0333, lng: 64.8500, address: "Qiziltepa tumani, Logistika markazi" },
    { id: 7, name: "Konimex Desert-Relay", lat: 40.2833, lng: 65.0833, address: "Konimex tumani, Magistral aloqa nuqtasi" }
];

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
                id: `LOC-${Date.now()}` 
            });
        },
    });
    return null;
}

export default function NavoiyContact() {
    const [devices, setDevices] = useState([]);
    const [geoData, setGeoData] = useState(null);
    const [geoDataLoaded, setGeoDataLoaded] = useState(false);
    const [currentTime, setCurrentTime] = useState(new Date());
    const [isVoiceActive, setIsVoiceActive] = useState(false);
    
    const [savedLocations, setSavedLocations] = useState(() => {
        const saved = localStorage.getItem('navoiyLocations');
        if (saved) return JSON.parse(saved);
        
        // Agar localStorage bo'sh bo'lsa, Navoiy qurilmalarini default qilib qo'yish
        return navoiySectors.map(device => ({
            ...device,
            sector: device.name.split(' ')[0] || "Navoiy",
            description: device.address,
            id: `LOC-${device.id}`,
            lastRecording: null
        }));
    });

    const [linkedNode, setLinkedNode] = useState(() => {
        const saved = localStorage.getItem('navoiyLinkedNode');
        return saved ? JSON.parse(saved) : null;
    });

    const mapRef = useRef(null);
    const socketRef = useRef(null);
    const audioContextRef = useRef(null);
    const mediaStreamRef = useRef(null);
    const processorRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);

    // Lokatsiyalarni localStorage'ga saqlash
    useEffect(() => {
        localStorage.setItem('navoiyLocations', JSON.stringify(savedLocations));
    }, [savedLocations]);

    // Yangi manzil qo'shish
    const addNewLocationManually = () => {
        const name = prompt("Yangi manzil nomi:");
        if (!name) return;
        const sector = prompt("Qurilma nomi:");
        const description = prompt("Qurilmaning ID si:");
        const center = mapRef.current ? mapRef.current.getCenter() : { lat: 41.1, lng: 64.6 };
        
        const newLoc = {
            lat: center.lat,
            lng: center.lng,
            name: name,
            sector: sector || "Noma'lum",
            description: description || "",
            id: `LOC-${Date.now()}`,
            lastRecording: null 
        };

        setSavedLocations(prev => [...prev, newLoc]);
        alert("Manzil muvaffaqiyatli qo'shildi!");
    };

    // Audio to'xtatish
    const stopAudio = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
        if (processorRef.current) { processorRef.current.disconnect(); processorRef.current = null; }
        if (mediaStreamRef.current) { mediaStreamRef.current.getTracks().forEach(track => track.stop()); mediaStreamRef.current = null; }
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') { audioContextRef.current.close(); audioContextRef.current = null; }
    };

    // Audio boshlash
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

    // Yozuvni o'chirish
    const deleteRecording = (id) => {
        if(window.confirm("Ushbu suhbat yozuvini o'chirmoqchimisiz?")) {
            setSavedLocations(prev => prev.map(loc => 
                loc.id === id ? { ...loc, lastRecording: null } : loc
            ));
        }
    };

    // Bog'lanishni yopish
    const handleCloseConnection = () => {
        stopAudio();
        if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
            socketRef.current.send(JSON.stringify({ type: 'close', deviceId: linkedNode?.deviceId }));
        }
        if (mapRef.current) mapRef.current.flyTo([41.1, 64.6], 9, { duration: 1.5 });
        setLinkedNode(null);
        setIsVoiceActive(false);
        localStorage.removeItem('navoiyLinkedNode');
    };

    // Manzilni o'chirish
    const handleDeleteLocation = (loc) => {
        if (window.confirm(`"${loc.name}" manzilini o'chirmoqchimisiz?`)) {
            setSavedLocations(prev => prev.filter(l => l.id !== loc.id));
            if (linkedNode?.id === loc.id) handleCloseConnection();
        }
    };

    // Bog'lanish o'rnatish
    const handleEstablishLink = (location) => {
        const deviceId = devices.length > 0 ? devices[0].id : "DEV-NAVOIY-001";
        const newNode = { ...location, pos: { lat: location.lat, lng: location.lng }, deviceId: deviceId };
        setLinkedNode(newNode);
        localStorage.setItem('navoiyLinkedNode', JSON.stringify(newNode));
        if (mapRef.current) mapRef.current.flyTo([location.lat, location.lng], 16, { duration: 1.5 });
    };

    // Ovozni yoqish/o'chirish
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

    // WebSocket va GeoJSON yuklash
    useEffect(() => {
        fetch('https://raw.githubusercontent.com/crebor-online/uzbekistan-geojson/master/uzbekistan.json')
            .then(res => res.json())
            .then(data => {
                console.log("GeoJSON ma'lumotlari yuklandi:", data);
                // Navoiy viloyatini topish
                const region = data.features.find(f => 
                    f.properties.name_uz === "Navoiy" || 
                    f.properties.name === "Navoiy" ||
                    f.properties.name === "Navoi"
                );
                
                if (region) {
                    console.log("Navoiy viloyati topildi:", region);
                    setGeoData(region);
                } else {
                    console.log("Navoiy viloyati topilmadi, barcha regionlar:", 
                        data.features.map(f => f.properties.name_uz || f.properties.name));
                }
                setGeoDataLoaded(true);
            })
            .catch(err => console.error("GeoJSON yuklashda xato:", err));
        
        const ws = new WebSocket(`ws://${window.location.hostname}:80`);
        socketRef.current = ws;
        ws.onopen = () => ws.send(JSON.stringify({ type: 'frontend' }));
        ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                if (data.type === 'list') setDevices(data.devices);
            } catch (e) {}
        };
        
        const timer = setInterval(() => setCurrentTime(new Date()), 1000);
        return () => { clearInterval(timer); if (ws) ws.close(); stopAudio(); };
    }, []);

    // Xarita yuklangandan keyin Navoiy viloyatiga markazlash
    useEffect(() => {
        if (mapRef.current && geoData) {
            // Navoiy viloyati chegaralarini hisoblash
            const bounds = L.geoJSON(geoData).getBounds();
            mapRef.current.fitBounds(bounds, { padding: [50, 50] });
        }
    }, [geoData]);

    return (
        <div className="flex h-screen bg-black text-white font-sans overflow-hidden">
            {/* XARITA QISMI */}
            <div className="w-[70%] h-full flex flex-col relative border-r border-emerald-500/20">
                <div className="p-4 bg-gray-900/90 backdrop-blur-md flex justify-between items-center border-b border-emerald-500/20 z-[1000]">
                    <div>
                        <h1 className="text-xl font-black text-emerald-400 uppercase italic tracking-tighter">Navoiy Signal Mapper</h1>
                        <p className={`text-[9px] font-mono italic ${isVoiceActive ? 'text-red-500 animate-pulse' : 'text-gray-500'}`}>
                            {isVoiceActive ? `● TRANSMITTING TO: ${linkedNode?.name}` : "NAVOIY VILOYATI - XARITA ORQALI YOKI RO'YXATDAN QO'SHING"}
                        </p>
                    </div>
                    <div className="text-2xl font-mono text-emerald-400">{currentTime.toLocaleTimeString('uz-UZ')}</div>
                </div>

                <div className="flex-grow relative">
                    <MapContainer 
                        center={[41.1, 64.6]} 
                        zoom={8} 
                        style={{ height: '100%', width: '100%', background: '#050505' }} 
                        ref={mapRef} 
                        zoomControl={false}
                        whenCreated={(map) => {
                            // Xarita yaratilganda, agar geoData bo'lsa, viloyatga moslash
                            if (geoData) {
                                const bounds = L.geoJSON(geoData).getBounds();
                                map.fitBounds(bounds, { padding: [50, 50] });
                            }
                        }}
                    >
                        <TileLayer 
                            url="https://{s}.google.com/vt/lyrs=y,h&x={x}&y={y}&z={z}"
                            subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                            attribution='&copy; Google Maps'
                        />
                        
                        {/* Navoiy viloyati chegaralari - qalin va aniq ko'rinadigan qilib */}
                        {geoData && (
                            <GeoJSON 
                                key={JSON.stringify(geoData)} // Force re-render when geoData changes
                                data={geoData} 
                                style={{
                                    color: '#10B981', 
                                    weight: 4, 
                                    opacity: 0.9,
                                    fillColor: '#10B981',
                                    fillOpacity: 0.15,
                                    dashArray: '5, 8'
                                }}
                                onEachFeature={(feature, layer) => {
                                    // Viloyat nomini ko'rsatish
                                    layer.bindTooltip("Navoiy Viloyati", {
                                        permanent: true,
                                        direction: 'center',
                                        className: 'region-label'
                                    });
                                }}
                            />
                        )}
                        
                        {/* Agar geoData yuklanmagan bo'lsa, yuklanayotgan indicator */}
                        {!geoDataLoaded && (
                            <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-emerald-500">
                                Yuklanmoqda...
                            </div>
                        )}
                        
                        <MapPicker onPick={(newLoc) => setSavedLocations(prev => [...prev, newLoc])} />
                        
                        {/* Saqlangan manzillar */}
                        {savedLocations.map(loc => (
                            <Marker key={loc.id} position={[loc.lat, loc.lng]} icon={greenIcon} />
                        ))}
                        
                        {/* Aktiv aloqa doirasi */}
                        {isVoiceActive && linkedNode && (
                            <Circle 
                                center={linkedNode.pos || [linkedNode.lat, linkedNode.lng]} 
                                radius={180} 
                                pathOptions={{ 
                                    color: '#ef4444', 
                                    fillColor: '#ef4444', 
                                    fillOpacity: 0.3,
                                    weight: 2
                                }} 
                            />
                        )}
                    </MapContainer>
                </div>
            </div>

            {/* RO'YXAT QISMI (CONTACT) */}
            <div className="w-[30%] bg-[#080d0b] p-6 flex flex-col gap-6">
                <div className="flex justify-between items-center border-b border-emerald-500/20 pb-4">
                    <h3 className="text-emerald-500 text-[10px] font-black tracking-[0.3em] uppercase italic">Navoiy Manzillar</h3>
                    <button 
                        onClick={addNewLocationManually} 
                        className="bg-emerald-500 hover:bg-emerald-400 text-black w-8 h-8 rounded-full flex items-center justify-center font-bold transition-all shadow-[0_0_15px_rgba(16,185,129,0.4)]"
                        title="Yangi manzil qo'shish"
                    >
                        +
                    </button>
                </div>

                <div className="flex-grow overflow-y-auto space-y-4 custom-scrollbar pr-2">
                    {savedLocations.length === 0 ? (
                        <div className="text-center py-10 text-gray-600 italic text-xs">
                            Hozircha manzillar yo'q. Xaritadan nuqta tanlang yoki + tugmasini bosing.
                        </div>
                    ) : (
                        savedLocations.map(loc => (
                            <div key={loc.id} className={`p-5 rounded-3xl border transition-all duration-500 ${linkedNode?.id === loc.id ? 'bg-emerald-500/10 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.15)]' : 'bg-black/40 border-emerald-500/20'}`}>
                                <div className="flex justify-between items-start mb-4">
                                    <div 
                                        onClick={() => {
                                            if (mapRef.current) {
                                                mapRef.current.flyTo([loc.lat, loc.lng], 14, { duration: 1.5 });
                                            }
                                        }} 
                                        className="cursor-pointer group flex-1"
                                    >
                                        <h4 className="font-bold text-emerald-400 text-sm uppercase group-hover:text-white transition-colors">
                                            {loc.name}
                                        </h4>
                                        <p className="text-[10px] text-emerald-200/60 font-mono italic">
                                            {loc.sector} | {loc.description}
                                        </p>
                                        <p className="text-[8px] text-gray-500 mt-1">
                                            {loc.lat.toFixed(4)}°N, {loc.lng.toFixed(4)}°E
                                        </p>
                                    </div>
                                    <button 
                                        onClick={() => handleDeleteLocation(loc)} 
                                        className="text-gray-600 hover:text-red-500 p-1 transition-colors ml-2"
                                        title="O'chirish"
                                    >
                                        ✕
                                    </button>
                                </div>

                                {loc.lastRecording && (
                                    <div className="mb-4 bg-emerald-500/5 p-2 rounded-xl border border-emerald-500/10 relative group/audio">
                                        <div className="flex justify-between items-center mb-1">
                                            <p className="text-[8px] text-emerald-500 uppercase font-black">Oxirgi suhbat:</p>
                                            <button 
                                                onClick={() => deleteRecording(loc.id)} 
                                                className="text-[8px] text-red-500 hover:text-red-400 font-bold uppercase tracking-tighter transition-colors"
                                            >
                                                O'chirish
                                            </button>
                                        </div>
                                        <audio 
                                            src={loc.lastRecording} 
                                            controls 
                                            className="w-full h-6 opacity-60 hover:opacity-100 transition-opacity"
                                        />
                                    </div>
                                )}

                                {linkedNode?.id !== loc.id ? (
                                    <button 
                                        onClick={() => handleEstablishLink(loc)} 
                                        className="w-full bg-emerald-900/30 hover:bg-emerald-600 border border-emerald-500/30 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                                    >
                                        Bog'lanish
                                    </button>
                                ) : (
                                    <div className="flex gap-2">
                                        <button 
                                            onClick={toggleVoice} 
                                            className={`flex-grow py-3 rounded-xl text-[10px] font-black uppercase transition-all ${isVoiceActive ? 'bg-red-600 animate-pulse' : 'bg-emerald-600 hover:bg-emerald-500'}`}
                                        >
                                            {isVoiceActive ? 'Ovozni Yopish' : 'Ovozli Aloqa'}
                                        </button>
                                        <button 
                                            onClick={handleCloseConnection} 
                                            className="px-4 bg-red-900/20 text-red-500 rounded-xl border border-red-500/20 text-[9px] font-black uppercase hover:bg-red-900/40 transition-all"
                                        >
                                            Uzish
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>

                {/* Footer ma'lumot */}
                <div className="pt-4 border-t border-emerald-900/30 text-[8px] text-gray-600 font-mono flex justify-between">
                    <span>Navoiy viloyati • {savedLocations.length} ta manzil</span>
                    <span className="text-emerald-700/50">NAV-OS v1.0</span>
                </div>
            </div>

            <style>{`
                .custom-scrollbar::-webkit-scrollbar { 
                    width: 3px; 
                }
                .custom-scrollbar::-webkit-scrollbar-thumb { 
                    background: #10b981; 
                    border-radius: 10px; 
                }
                .custom-scrollbar::-webkit-scrollbar-track {
                    background: #1a2a24;
                }
                .animate-pulse { 
                    animation: pulse 1s infinite; 
                }
                @keyframes pulse { 
                    0%, 100% { opacity: 1; } 
                    50% { opacity: 0.5; } 
                }
                audio::-webkit-media-controls-panel { 
                    background-color: #10b981; 
                }
                .region-label {
                    background: rgba(16, 185, 129, 0.2);
                    color: #10b981;
                    border: 1px solid #10b981;
                    border-radius: 4px;
                    padding: 2px 6px;
                    font-size: 10px;
                    font-weight: bold;
                    text-transform: uppercase;
                    letter-spacing: 1px;
                    backdrop-filter: blur(2px);
                }
            `}</style>
        </div>
    );
}