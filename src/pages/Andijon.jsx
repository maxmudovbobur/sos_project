import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, GeoJSON, Marker, Circle, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Marker ikonkasini sozlash (Andijon uchun ko'k rangli marker)
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
const blueIcon = new L.Icon({
    iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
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
                id: `AND-LOC-${Date.now()}` 
            });
        },
    });
    return null;
}

export default function AndijanContact() {
    const [devices, setDevices] = useState([]);
    const [geoData, setGeoData] = useState(null);
    const [currentTime, setCurrentTime] = useState(new Date());
    const [isVoiceActive, setIsVoiceActive] = useState(false);
    
    const [savedLocations, setSavedLocations] = useState(() => {
        const saved = localStorage.getItem('savedLocationsAndijan');
        return saved ? JSON.parse(saved) : [];
    });

    const [linkedNode, setLinkedNode] = useState(() => {
        const saved = localStorage.getItem('linkedNodeAndijan');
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
        localStorage.setItem('savedLocationsAndijan', JSON.stringify(savedLocations));
    }, [savedLocations]);

    // MANZILNI QO'LDA QO'SHISH
    const addNewLocationManually = () => {
        const name = prompt("Yangi manzil nomi:");
        if (!name) return;
        const sector = prompt("Qurilma nomi:");
        const description = prompt("Qurilmaning ID si:");
        const center = mapRef.current ? mapRef.current.getCenter() : { lat: 40.75, lng: 72.33 };
        
        const newLoc = {
            lat: center.lat,
            lng: center.lng,
            name: name,
            sector: sector || "Noma'lum",
            description: description || "",
            id: `AND-LOC-${Date.now()}`,
            lastRecording: null 
        };

        setSavedLocations(prev => [...prev, newLoc]);
        alert("Andijon manzili muvaffaqiyatli qo'shildi!");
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
        if (mapRef.current) mapRef.current.flyTo([40.75, 72.33], 10, { duration: 1.5 });
        setLinkedNode(null);
        setIsVoiceActive(false);
        localStorage.removeItem('linkedNodeAndijan');
    };

    const handleDeleteLocation = (loc) => {
        if (window.confirm(`"${loc.name}" manzilini o'chirmoqchimisiz?`)) {
            setSavedLocations(prev => prev.filter(l => l.id !== loc.id));
            if (linkedNode?.id === loc.id) handleCloseConnection();
        }
    };

    const handleEstablishLink = (location) => {
        const deviceId = devices.length > 0 ? devices[0].id : "AND-DEV-DEFAULT"; 
        const newNode = { ...location, pos: { lat: location.lat, lng: location.lng }, deviceId: deviceId };
        setLinkedNode(newNode);
        localStorage.setItem('linkedNodeAndijan', JSON.stringify(newNode));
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
                const region = data.features.find(f => f.properties.name_uz === "Andijon");
                setGeoData(region);
            });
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

    return (
        <div className="flex h-screen bg-black text-white font-sans overflow-hidden">
            {/* XARITA QISMI */}
            <div className="w-[70%] h-full flex flex-col relative border-r border-blue-500/20">
                <div className="p-4 bg-gray-900/90 backdrop-blur-md flex justify-between items-center border-b border-blue-500/20 z-[1000]">
                    <div>
                        <h1 className="text-xl font-black text-blue-400 uppercase italic tracking-tighter">Andijan Signal Mapper</h1>
                        <p className={`text-[9px] font-mono italic ${isVoiceActive ? 'text-red-500 animate-pulse' : 'text-gray-500'}`}>
                            {isVoiceActive ? `● TRANSMITTING TO: ${linkedNode?.name}` : "XARITA ORQALI YOKI RO'YXATDAN QO'SHING"}
                        </p>
                    </div>
                    <div className="text-2xl font-mono text-blue-400">{currentTime.toLocaleTimeString('uz-UZ')}</div>
                </div>

                <div className="flex-grow relative">
                    <MapContainer center={[40.75, 72.33]} zoom={11} style={{ height: '100%', background: '#050505' }} ref={mapRef} zoomControl={false}>
                        <TileLayer 
                            url="https://{s}.google.com/vt/lyrs=y,h&x={x}&y={y}&z={z}"
                            subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                            attribution='&copy; Google Maps'
                        />
                        {geoData && <GeoJSON data={geoData} style={{ color: '#3B82F6', weight: 2, fillOpacity: 0.05 }} />}
                        <MapPicker onPick={(newLoc) => setSavedLocations(prev => [...prev, newLoc])} />
                        {savedLocations.map(loc => (
                            <Marker key={loc.id} position={[loc.lat, loc.lng]} icon={blueIcon} />
                        ))}
                        {isVoiceActive && linkedNode && (
                            <Circle center={linkedNode.pos || [linkedNode.lat, linkedNode.lng]} radius={180} pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.3 }} />
                        )}
                    </MapContainer>
                </div>
            </div>

            {/* RO'YXAT QISMI (CONTACT) */}
            <div className="w-[30%] bg-[#080b0d] p-6 flex flex-col gap-6">
                <div className="flex justify-between items-center border-b border-blue-500/20 pb-4">
                    <h3 className="text-blue-500 text-[10px] font-black tracking-[0.3em] uppercase italic">Saqlangan Manzillar</h3>
                    <button onClick={addNewLocationManually} className="bg-blue-500 hover:bg-blue-400 text-black w-8 h-8 rounded-full flex items-center justify-center font-bold transition-all shadow-[0_0_15px_rgba(59,130,246,0.4)]">+</button>
                </div>

                <div className="flex-grow overflow-y-auto space-y-4 custom-scrollbar pr-2">
                    {savedLocations.length === 0 ? (
                        <div className="text-center py-10 text-gray-600 italic text-xs">Andijonda hozircha manzillar yo'q.</div>
                    ) : (
                        savedLocations.map(loc => (
                            <div key={loc.id} className={`p-5 rounded-3xl border transition-all duration-500 ${linkedNode?.id === loc.id ? 'bg-blue-500/10 border-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.15)]' : 'bg-black/40 border-blue-500/20'}`}>
                                <div className="flex justify-between items-start mb-4">
                                    <div onClick={() => mapRef.current.flyTo([loc.lat, loc.lng], 16)} className="cursor-pointer group">
                                        <h4 className="font-bold text-blue-400 text-sm uppercase group-hover:text-white transition-colors">{loc.name}</h4>
                                        <p className="text-[10px] text-blue-200/60 font-mono italic">{loc.sector} | {loc.description}</p>
                                    </div>
                                    <button onClick={() => handleDeleteLocation(loc)} className="text-gray-600 hover:text-red-500 p-1 transition-colors">✕</button>
                                </div>

                                {loc.lastRecording && (
                                    <div className="mb-4 bg-blue-500/5 p-2 rounded-xl border border-blue-500/10">
                                        <div className="flex justify-between items-center mb-1">
                                            <p className="text-[8px] text-blue-500 uppercase font-black">Oxirgi suhbat:</p>
                                            <button onClick={() => deleteRecording(loc.id)} className="text-[8px] text-red-500 hover:text-red-400 font-bold uppercase tracking-tighter transition-colors">O'chirish</button>
                                        </div>
                                        <audio src={loc.lastRecording} controls className="w-full h-6 opacity-60 hover:opacity-100 transition-opacity" />
                                    </div>
                                )}

                                {linkedNode?.id !== loc.id ? (
                                    <button onClick={() => handleEstablishLink(loc)} className="w-full bg-blue-900/30 hover:bg-blue-600 border border-blue-500/30 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all">Bog'lanish</button>
                                ) : (
                                    <div className="flex gap-2">
                                        <button onClick={toggleVoice} className={`flex-grow py-3 rounded-xl text-[10px] font-black uppercase transition-all ${isVoiceActive ? 'bg-red-600 animate-pulse' : 'bg-blue-600 hover:bg-blue-500'}`}>{isVoiceActive ? 'Ovozni Yopish' : 'Ovozli Aloqa'}</button>
                                        <button onClick={handleCloseConnection} className="px-4 bg-red-900/20 text-red-500 rounded-xl border border-red-500/20 text-[9px] font-black uppercase">Uzish</button>
                                    </div>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>

            <style>{`
                .custom-scrollbar::-webkit-scrollbar { width: 3px; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: #3b82f6; border-radius: 10px; }
                .animate-pulse { animation: pulse 1s infinite; }
                @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
                audio::-webkit-media-controls-panel { background-color: #3b82f6; }
            `}</style>
        </div>
    );
}
























// import React, { useState, useEffect, useRef } from 'react';
// import { MapContainer, TileLayer, GeoJSON, Marker, Circle, useMapEvents } from 'react-leaflet';
// import 'leaflet/dist/leaflet.css';
// import L from 'leaflet';

// // Marker ikonkasini sozlash
// import markerShadow from 'leaflet/dist/images/marker-shadow.png';
// const greenIcon = new L.Icon({
//     iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
//     shadowUrl: markerShadow,
//     iconSize: [25, 41],
//     iconAnchor: [12, 41],
//     popupAnchor: [1, -34],
//     shadowSize: [41, 41]
// });


// // Xaritadan nuqta tanlash komponenti
// function MapPicker({ onPick }) {
//     useMapEvents({
//         click(e) {
//             const name = prompt("Manzil nomini kiriting:");
//             if (!name) return;
//             const sector = prompt("Sektorni kiriting (masalan: 1-sektor):");
//             if (!sector) return;
//             const description = prompt("Qo'shimcha ma'lumot (masalan: Markaziy Baza):");
//             if (!description) return;

//             onPick({ 
//                 lat: e.latlng.lat, 
//                 lng: e.latlng.lng, 
//                 name: name,
//                 sector: sector,
//                 description: description,
//                 id: `LOC-${Date.now()}` 
//             });
//         },
//     });
//     return null;
// }

// export default function NamanganContact() {
//     const [devices, setDevices] = useState([]);
//     const [geoData, setGeoData] = useState(null);
//     const [currentTime, setCurrentTime] = useState(new Date());
//     const [isVoiceActive, setIsVoiceActive] = useState(false);
    
//     const [savedLocations, setSavedLocations] = useState(() => {
//         const saved = localStorage.getItem('savedLocations');
//         return saved ? JSON.parse(saved) : [];
//     });

//     const [linkedNode, setLinkedNode] = useState(() => {
//         const saved = localStorage.getItem('linkedNode');
//         return saved ? JSON.parse(saved) : null;
//     });

//     const mapRef = useRef(null);
//     const socketRef = useRef(null);
//     const audioContextRef = useRef(null);
//     const mediaStreamRef = useRef(null);
//     const processorRef = useRef(null);

//     useEffect(() => {
//         localStorage.setItem('savedLocations', JSON.stringify(savedLocations));
//     }, [savedLocations]);

//     const stopAudio = () => {
//         if (processorRef.current) {
//             processorRef.current.disconnect();
//             processorRef.current = null;
//         }
//         if (mediaStreamRef.current) {
//             mediaStreamRef.current.getTracks().forEach(track => track.stop());
//             mediaStreamRef.current = null;
//         }
//         if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
//             audioContextRef.current.close();
//             audioContextRef.current = null;
//         }
//     };

//     const startAudio = async () => {
//         try {
//             const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
//             mediaStreamRef.current = stream;
//             audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
//             const source = audioContextRef.current.createMediaStreamSource(stream);
//             processorRef.current = audioContextRef.current.createScriptProcessor(4096, 1, 1);
//             processorRef.current.onaudioprocess = (e) => {
//                 if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//                     const inputData = e.inputBuffer.getChannelData(0);
//                     const pcmData = new Int16Array(inputData.length);
//                     for (let i = 0; i < inputData.length; i++) {
//                         pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
//                     }
//                     socketRef.current.send(pcmData.buffer);
//                 }
//             };
//             source.connect(processorRef.current);
//             processorRef.current.connect(audioContextRef.current.destination);
//         } catch (err) {
//             console.error("Mikrofon xatosi.");
//         }
//     };


//     const handleCloseConnection = () => {
//         stopAudio();
//         if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//             socketRef.current.send(JSON.stringify({ type: 'close', deviceId: linkedNode?.deviceId }));
//         }
//         if (mapRef.current) mapRef.current.flyTo([41.0, 71.45], 10, { duration: 1.5 });
//         setLinkedNode(null);
//         setIsVoiceActive(false);
//         localStorage.removeItem('linkedNode');
//     };

//     const handleDeleteLocation = (loc) => {
//         if (window.confirm(`"${loc.name}" manzilini o'chirmoqchimisiz?`)) {
//             setSavedLocations(prev => prev.filter(l => l.id !== loc.id));
//             if (linkedNode?.id === loc.id) handleCloseConnection();
//         }
//     };

//     const handleEstablishLink = (location) => {
//         const deviceId = devices.length > 0 ? devices[0].id : "DEV-DEFAULT"; 
//         const newNode = { ...location, pos: { lat: location.lat, lng: location.lng }, deviceId: deviceId };
//         setLinkedNode(newNode);
//         localStorage.setItem('linkedNode', JSON.stringify(newNode));
//         if (mapRef.current) mapRef.current.flyTo([location.lat, location.lng], 15, { duration: 1.5 });
//     };

//     const toggleVoice = () => {
//         if (!linkedNode) return;
//         const nextState = !isVoiceActive;
//         setIsVoiceActive(nextState);
//         if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//             socketRef.current.send(JSON.stringify({ 
//                 type: nextState ? 'authorize' : 'close', 
//                 deviceId: linkedNode.deviceId,
//                 status: nextState ? 'start' : 'stop'
//             }));
//         }
//         if (nextState) startAudio(); else stopAudio();
//     };

//     useEffect(() => {
//         fetch('https://raw.githubusercontent.com/crebor-online/uzbekistan-geojson/master/uzbekistan.json')
//             .then(res => res.json())
//             .then(data => {
//                 const region = data.features.find(f => f.properties.name_uz === "Namangan");
//                 setGeoData(region);
//             });
//         const ws = new WebSocket(`ws://${window.location.hostname}:80`);
//         socketRef.current = ws;
//         ws.onopen = () => ws.send(JSON.stringify({ type: 'frontend' }));
//         ws.onmessage = (event) => {
//             try {
//                 const data = JSON.parse(event.data);
//                 if (data.type === 'list') setDevices(data.devices);
//             } catch (e) {}
//         };
//         const timer = setInterval(() => setCurrentTime(new Date()), 1000);
//         return () => { clearInterval(timer); if (ws) ws.close(); stopAudio(); };
//     }, []);

//     return (
//         <div className="flex h-screen bg-black text-white font-sans overflow-hidden">
//             <div className="w-[70%] h-full flex flex-col relative border-r border-emerald-500/20">
//                 <div className="p-4 bg-gray-900/90 backdrop-blur-md flex justify-between items-center border-b border-emerald-500/20 z-[1000]">
//                     <div>
//                         <h1 className="text-xl font-black text-emerald-400 uppercase italic tracking-tighter">Namangan Signal Mapper</h1>
//                         <p className={`text-[9px] font-mono italic ${isVoiceActive ? 'text-red-500 animate-pulse' : 'text-gray-500'}`}>
//                             {isVoiceActive ? `● TRANSMITTING TO: ${linkedNode?.name}` : "XARITAGA BOSIB YANGI MANZIL QO'SHING"}
//                         </p>
//                     </div>
//                     <div className="text-2xl font-mono text-emerald-400">{currentTime.toLocaleTimeString('uz-UZ')}</div>
//                 </div>


//                 <div className="flex-grow relative">
//                     <MapContainer center={[41.0, 71.45]} zoom={10} style={{ height: '100%', background: '#050505' }} ref={mapRef} zoomControl={false}>
//                         {/* GOOGLE MAPS HYBRID LAYER 
//                             Bu qatlam sun'iy yo'ldosh rasmi ustiga barcha nomlarni (ko'chalar, tashkilotlar) chiqaradi
//                         */}
//                         <TileLayer 
//                             url="https://{s}.google.com/vt/lyrs=y,h&x={x}&y={y}&z={z}"
//                             subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
//                             attribution='&copy; Google Maps'
//                         />
                        
//                         {geoData && <GeoJSON data={geoData} style={{ color: '#10B981', weight: 2, fillOpacity: 0.05 }} />}
//                         <MapPicker onPick={(newLoc) => setSavedLocations(prev => [...prev, newLoc])} />
//                         {savedLocations.map(loc => (
//                             <Marker key={loc.id} position={[loc.lat, loc.lng]} icon={greenIcon} />
//                         ))}
//                         {isVoiceActive && linkedNode && (
//                             <Circle center={linkedNode.pos} radius={180} pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.3 }} />
//                         )}
//                     </MapContainer>
//                 </div>
//             </div>

//             <div className="w-[30%] bg-[#080d0b] p-6 flex flex-col gap-6">
//                 <h3 className="text-emerald-500 text-[10px] font-black tracking-[0.3em] uppercase border-b border-emerald-500/20 pb-4 italic">Saqlangan Manzillar</h3>
//                 <div className="flex-grow overflow-y-auto space-y-4 custom-scrollbar">
//                     {savedLocations.map(loc => (
//                         <div key={loc.id} className={`p-5 rounded-3xl border transition-all duration-500 ${linkedNode?.id === loc.id ? 'bg-emerald-500/10 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.15)]' : 'bg-black/40 border-emerald-500/20'}`}>
//                             <div className="flex justify-between items-start mb-4">
//                                 <div>
//                                     <h4 className="font-bold text-emerald-400 text-sm uppercase">{loc.name}</h4>
//                                     <p className="text-[10px] text-emerald-200/60 font-mono italic">{loc.sector} | {loc.description}</p>
//                                     <p className="text-[8px] text-gray-500 font-mono mt-1">LAT: {loc.lat.toFixed(4)} LNG: {loc.lng.toFixed(4)}</p>
//                                 </div>
//                                 <button onClick={() => handleDeleteLocation(loc)} className="text-gray-600 hover:text-red-500 p-1">✕</button>
//                             </div>
//                             {linkedNode?.id !== loc.id ? (
//                                 <button onClick={() => handleEstablishLink(loc)} className="w-full bg-emerald-900/30 hover:bg-emerald-600 border border-emerald-500/30 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all">
//                                     Bog'lanish
//                                 </button>
//                             ) : (
//                                 <div className="flex gap-2">
//                                     <button onClick={toggleVoice} className={`flex-grow py-3 rounded-xl text-[10px] font-black uppercase transition-all ${isVoiceActive ? 'bg-red-600 animate-pulse' : 'bg-emerald-600 hover:bg-emerald-500'}`}>
//                                         {isVoiceActive ? 'Ovozni Yopish' : 'Ovozli Aloqa'}
//                                     </button>
//                                     <button onClick={handleCloseConnection} className="px-4 bg-red-900/20 text-red-500 rounded-xl border border-red-500/20 text-[9px] font-black uppercase">Uzish</button>
//                                 </div>
//                             )}

//                         </div>
//                     ))}
//                 </div>
//             </div>

//             <style>{`
//                 .custom-scrollbar::-webkit-scrollbar { width: 3px; }
//                 .custom-scrollbar::-webkit-scrollbar-thumb { background: #10b981; border-radius: 10px; }
//                 .animate-pulse { animation: pulse 1s infinite; }
//                 @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
//             `}</style>
//         </div>
//     );
// }
























// import React, { useState, useEffect, useRef } from 'react';
// import { MapContainer, TileLayer, GeoJSON, Marker, Circle, useMapEvents } from 'react-leaflet';
// import 'leaflet/dist/leaflet.css';
// import L from 'leaflet';

// // Marker ikonkasini sozlash
// import markerShadow from 'leaflet/dist/images/marker-shadow.png';
// const greenIcon = new L.Icon({
//     iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
//     shadowUrl: markerShadow,
//     iconSize: [25, 41],
//     iconAnchor: [12, 41],
//     popupAnchor: [1, -34],
//     shadowSize: [41, 41]
// });

// // Xaritadan nuqta tanlash komponenti
// function MapPicker({ onPick }) {
//     useMapEvents({
//         click(e) {
//             const name = prompt("Manzil nomini kiriting:");
//             if (!name) return;
//             const sector = prompt("Sektorni kiriting:");
//             if (!sector) return;
//             const description = prompt("Tavsif:");
            
//             onPick({ 
//                 lat: e.latlng.lat, 
//                 lng: e.latlng.lng, 
//                 name, sector, description,
//                 id: `LOC-${Date.now()}` 
//             });
//         },
//     });
//     return null;
// }

// export default function NamanganContact() {
//     const [devices, setDevices] = useState([]);
//     const [geoData, setGeoData] = useState(null);
//     const [currentTime, setCurrentTime] = useState(new Date());
//     const [isVoiceActive, setIsVoiceActive] = useState(false);
    
//     const [savedLocations, setSavedLocations] = useState(() => {
//         const saved = localStorage.getItem('savedLocations');
//         return saved ? JSON.parse(saved) : [];
//     });

//     const [linkedNode, setLinkedNode] = useState(() => {
//         const saved = localStorage.getItem('linkedNode');
//         return saved ? JSON.parse(saved) : null;
//     });

//     const mapRef = useRef(null);
//     const socketRef = useRef(null);
//     const audioContextRef = useRef(null);
//     const mediaStreamRef = useRef(null);
//     const processorRef = useRef(null);
//     const mediaRecorderRef = useRef(null);
//     const audioChunksRef = useRef([]);

//     useEffect(() => {
//         localStorage.setItem('savedLocations', JSON.stringify(savedLocations));
//     }, [savedLocations]);

//     const addNewLocationManually = () => {
//         const name = prompt("Yangi manzil nomi:");
//         if (!name) return;
//         const sector = prompt("Qurilma nomi:");
//         const description = prompt("Qurilmaning ID si:");
//         const center = mapRef.current ? mapRef.current.getCenter() : { lat: 41.0, lng: 71.45 };
        
//         const newLoc = {
//             lat: center.lat,
//             lng: center.lng,
//             name: name,
//             sector: sector || "Noma'lum",
//             description: description || "",
//             id: `LOC-${Date.now()}`,
//             lastRecording: null 
//         };

//         setSavedLocations(prev => [...prev, newLoc]);
//         alert("Manzil muvaffaqiyatli qo'shildi!");
//     };

//     const stopAudio = () => {
//         if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
//             mediaRecorderRef.current.stop();
//         }
//         if (processorRef.current) { processorRef.current.disconnect(); processorRef.current = null; }
//         if (mediaStreamRef.current) { mediaStreamRef.current.getTracks().forEach(track => track.stop()); mediaStreamRef.current = null; }
//         if (audioContextRef.current && audioContextRef.current.state !== 'closed') { audioContextRef.current.close(); audioContextRef.current = null; }
//     };

//     const startAudio = async () => {
//         try {
//             const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
//             mediaStreamRef.current = stream;
//             audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
//             const source = audioContextRef.current.createMediaStreamSource(stream);
//             processorRef.current = audioContextRef.current.createScriptProcessor(4096, 1, 1);
            
//             processorRef.current.onaudioprocess = (e) => {
//                 if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//                     const inputData = e.inputBuffer.getChannelData(0);
//                     const pcmData = new Int16Array(inputData.length);
//                     for (let i = 0; i < inputData.length; i++) {
//                         pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
//                     }
//                     socketRef.current.send(pcmData.buffer);
//                 }
//             };
//             source.connect(processorRef.current);
//             processorRef.current.connect(audioContextRef.current.destination);

//             audioChunksRef.current = [];
//             const mediaRecorder = new MediaRecorder(stream);
//             mediaRecorderRef.current = mediaRecorder;
//             mediaRecorder.ondataavailable = (event) => {
//                 if (event.data.size > 0) audioChunksRef.current.push(event.data);
//             };
//             mediaRecorder.onstop = () => {
//                 const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
//                 const reader = new FileReader();
//                 reader.readAsDataURL(audioBlob);
//                 reader.onloadend = () => {
//                     const base64Audio = reader.result;
//                     setSavedLocations(prev => prev.map(loc => 
//                         loc.id === linkedNode?.id ? { ...loc, lastRecording: base64Audio } : loc
//                     ));
//                 };
//             };
//             mediaRecorder.start();
//         } catch (err) { console.error("Mikrofon xatosi."); }
//     };

//     const deleteRecording = (id) => {
//         if(window.confirm("Ushbu suhbat yozuvini o'chirmoqchimisiz?")) {
//             setSavedLocations(prev => prev.map(loc => 
//                 loc.id === id ? { ...loc, lastRecording: null } : loc
//             ));
//         }
//     };

//     const handleCloseConnection = () => {
//         stopAudio();
//         if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//             socketRef.current.send(JSON.stringify({ type: 'close', deviceId: linkedNode?.deviceId }));
//         }
//         if (mapRef.current) mapRef.current.flyTo([41.0, 71.45], 10, { duration: 1.5 });
//         setLinkedNode(null);
//         setIsVoiceActive(false);
//         localStorage.removeItem('linkedNode');
//     };

//     const handleDeleteLocation = (loc) => {
//         if (window.confirm(`"${loc.name}" manzilini o'chirmoqchimisiz?`)) {
//             setSavedLocations(prev => prev.filter(l => l.id !== loc.id));
//             if (linkedNode?.id === loc.id) handleCloseConnection();
//         }
//     };

//     const handleEstablishLink = (location) => {
//         const deviceId = devices.length > 0 ? devices[0].id : "DEV-DEFAULT"; 
//         const newNode = { ...location, pos: { lat: location.lat, lng: location.lng }, deviceId: deviceId };
//         setLinkedNode(newNode);
//         localStorage.setItem('linkedNode', JSON.stringify(newNode));
//         if (mapRef.current) mapRef.current.flyTo([location.lat, location.lng], 16, { duration: 1.5 });
//     };

//     const toggleVoice = () => {
//         if (!linkedNode) return;
//         const nextState = !isVoiceActive;
//         setIsVoiceActive(nextState);
//         if (socketRef.current && socketRef.current.readyState === WebSocket.OPEN) {
//             socketRef.current.send(JSON.stringify({ 
//                 type: nextState ? 'authorize' : 'close', 
//                 deviceId: linkedNode.deviceId,
//                 status: nextState ? 'start' : 'stop'
//             }));
//         }
//         if (nextState) startAudio(); else stopAudio();
//     };

//     useEffect(() => {
//         fetch('https://raw.githubusercontent.com/crebor-online/uzbekistan-geojson/master/uzbekistan.json')
//             .then(res => res.json())
//             .then(data => {
//                 const region = data.features.find(f => f.properties.name_uz === "Namangan");
//                 setGeoData(region);
//             });
//         const ws = new WebSocket(`ws://${window.location.hostname}:80`);
//         socketRef.current = ws;
//         ws.onopen = () => ws.send(JSON.stringify({ type: 'frontend' }));
//         ws.onmessage = (event) => {
//             try {
//                 const data = JSON.parse(event.data);
//                 if (data.type === 'list') setDevices(data.devices);
//             } catch (e) {}
//         };
//         const timer = setInterval(() => setCurrentTime(new Date()), 1000);
//         return () => { clearInterval(timer); if (ws) ws.close(); stopAudio(); };
//     }, []);

//     return (
//         <div className="flex h-screen bg-black text-white font-sans overflow-hidden">
//             {/* XARITA QISMI */}
//             <div className="w-[70%] h-full flex flex-col relative border-r border-emerald-500/20">
//                 <div className="p-4 bg-gray-900/90 backdrop-blur-md flex justify-between items-center border-b border-emerald-500/20 z-[1000]">
//                     <div>
//                         <h1 className="text-xl font-black text-emerald-400 uppercase italic tracking-tighter">Namangan Signal Mapper</h1>
//                         <p className={`text-[9px] font-mono italic ${isVoiceActive ? 'text-red-500 animate-pulse' : 'text-gray-500'}`}>
//                             {isVoiceActive ? `● TRANSMITTING TO: ${linkedNode?.name}` : "XARITA ORQALI YOKI RO'YXATDAN QO'SHING"}
//                         </p>
//                     </div>
//                     <div className="text-2xl font-mono text-emerald-400">{currentTime.toLocaleTimeString('uz-UZ')}</div>
//                 </div>

//                 <div className="flex-grow relative">
//                     <MapContainer center={[41.0, 71.45]} zoom={11} style={{ height: '100%', background: '#050505' }} ref={mapRef} zoomControl={false}>
//                         <TileLayer 
//                             url="https://{s}.google.com/vt/lyrs=y,h&x={x}&y={y}&z={z}"
//                             subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
//                             attribution='&copy; Google Maps'
//                         />
//                         {geoData && <GeoJSON data={geoData} style={{ color: '#10B981', weight: 2, fillOpacity: 0.05 }} />}
//                         <MapPicker onPick={(newLoc) => setSavedLocations(prev => [...prev, newLoc])} />
//                         {savedLocations.map(loc => (
//                             <Marker key={loc.id} position={[loc.lat, loc.lng]} icon={greenIcon} />
//                         ))}
//                         {isVoiceActive && linkedNode && (
//                             <Circle center={linkedNode.pos || [linkedNode.lat, linkedNode.lng]} radius={180} pathOptions={{ color: '#ef4444', fillColor: '#ef4444', fillOpacity: 0.3 }} />
//                         )}
//                     </MapContainer>
//                 </div>
//             </div>

//             {/* RO'YXAT QISMI (CONTACT) */}
//             <div className="w-[30%] bg-[#080d0b] p-6 flex flex-col gap-6">
//                 <div className="flex justify-between items-center border-b border-emerald-500/20 pb-4">
//                     <h3 className="text-emerald-500 text-[10px] font-black tracking-[0.3em] uppercase italic">Saqlangan Manzillar</h3>
//                     <button onClick={addNewLocationManually} className="bg-emerald-500 hover:bg-emerald-400 text-black w-8 h-8 rounded-full flex items-center justify-center font-bold transition-all shadow-[0_0_15px_rgba(16,185,129,0.4)]">+</button>
//                 </div>

//                 <div className="flex-grow overflow-y-auto space-y-4 custom-scrollbar pr-2">
//                     {savedLocations.length === 0 ? (
//                         <div className="text-center py-10 text-gray-600 italic text-xs">Hozircha manzillar yo'q.</div>
//                     ) : (
//                         savedLocations.map(loc => (
//                             <div key={loc.id} className={`p-5 rounded-3xl border transition-all duration-500 ${linkedNode?.id === loc.id ? 'bg-emerald-500/10 border-emerald-500 shadow-[0_0_20px_rgba(16,185,129,0.15)]' : 'bg-black/40 border-emerald-500/20'}`}>
//                                 <div className="flex justify-between items-start mb-4">
//                                     <div onClick={() => mapRef.current.flyTo([loc.lat, loc.lng], 16)} className="cursor-pointer group">
//                                         <h4 className="font-bold text-emerald-400 text-sm uppercase group-hover:text-white transition-colors">{loc.name}</h4>
//                                         <p className="text-[10px] text-emerald-200/60 font-mono italic">{loc.sector} | {loc.description}</p>
//                                     </div>
//                                     <button onClick={() => handleDeleteLocation(loc)} className="text-gray-600 hover:text-red-500 p-1 transition-colors">✕</button>
//                                 </div>

//                                 {loc.lastRecording && (
//                                     <div className="mb-4 bg-emerald-500/5 p-2 rounded-xl border border-emerald-500/10 relative group/audio">
//                                         <div className="flex justify-between items-center mb-1">
//                                             <p className="text-[8px] text-emerald-500 uppercase font-black">Oxirgi suhbat:</p>
//                                             <button onClick={() => deleteRecording(loc.id)} className="text-[8px] text-red-500 hover:text-red-400 font-bold uppercase tracking-tighter transition-colors">O'chirish</button>
//                                         </div>
//                                         <audio src={loc.lastRecording} controls className="w-full h-6 opacity-60 hover:opacity-100 transition-opacity" />
//                                     </div>
//                                 )}

//                                 {linkedNode?.id !== loc.id ? (
//                                     <button onClick={() => handleEstablishLink(loc)} className="w-full bg-emerald-900/30 hover:bg-emerald-600 border border-emerald-500/30 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all">Bog'lanish</button>
//                                 ) : (
//                                     <div className="flex gap-2">
//                                         <button onClick={toggleVoice} className={`flex-grow py-3 rounded-xl text-[10px] font-black uppercase transition-all ${isVoiceActive ? 'bg-red-600 animate-pulse' : 'bg-emerald-600 hover:bg-emerald-500'}`}>{isVoiceActive ? 'Ovozni Yopish' : 'Ovozli Aloqa'}</button>
//                                         <button onClick={handleCloseConnection} className="px-4 bg-red-900/20 text-red-500 rounded-xl border border-red-500/20 text-[9px] font-black uppercase">Uzish</button>
//                                     </div>
//                                 )}
//                             </div>
//                         ))
//                     )}
//                 </div>
//             </div>

//             <style>{`
//                 .custom-scrollbar::-webkit-scrollbar { width: 3px; }
//                 .custom-scrollbar::-webkit-scrollbar-thumb { background: #10b981; border-radius: 10px; }
//                 .animate-pulse { animation: pulse 1s infinite; }
//                 @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
//                 audio::-webkit-media-controls-panel { background-color: #10b981; }
//             `}</style>
//         </div>
//     );
// }