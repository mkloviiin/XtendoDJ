"""Genera/actualiza un rekordbox.xml con grilla y cues de las extended exportadas."""
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import quote

KIND = {".mp3": "MP3 File", ".wav": "WAV File", ".flac": "FLAC File"}
COLORS = {"intro": (16, 177, 118), "song": (48, 90, 255), "outro": (230, 40, 40)}


def location(p):
    s = str(Path(p).resolve()).replace("\\", "/")
    return "file://localhost/" + quote(s, safe="/:()[]!$&'*+,;=~@")


def update(xml_path, audio_path, name, artist, bpm, duration, cues, tempo=None, playlist="XtendoDJ", offset=0.0):
    """`tempo`: lista de (tiempo_s, bpm, beat_en_compás). Si es None, grilla constante desde 0.
    `offset`: segundos que el archivo exportado suena corrido (retardo del codificador MP3)."""
    xml_path = Path(xml_path)
    audio_path = Path(audio_path)
    if xml_path.exists():
        tree = ET.parse(xml_path)
        root = tree.getroot()
    else:
        root = ET.Element("DJ_PLAYLISTS", Version="1.0.0")
        ET.SubElement(root, "PRODUCT", Name="rekordbox", Version="6.0.0", Company="AlphaTheta")
        ET.SubElement(root, "COLLECTION", Entries="0")
        tree = ET.ElementTree(root)

    coll = root.find("COLLECTION")
    loc = location(audio_path)
    for t in list(coll.findall("TRACK")):
        if t.get("Location") == loc:
            coll.remove(t)
    ids = [int(t.get("TrackID", 0)) for t in coll.findall("TRACK")]
    tid = max(ids, default=0) + 1

    t = ET.SubElement(coll, "TRACK", TrackID=str(tid), Name=name, Artist=artist,
                      Kind=KIND.get(audio_path.suffix.lower(), "WAV File"),
                      Size=str(audio_path.stat().st_size), TotalTime=str(int(round(duration))),
                      SampleRate="44100", AverageBpm=f"{bpm:.2f}", Location=loc)
    for ts, b, beat in (tempo or [(0.0, bpm, 1)]):
        ET.SubElement(t, "TEMPO", Inizio=f"{ts + offset:.3f}", Bpm=f"{b:.2f}", Metro="4/4", Battito=str(beat))
    for c in cues:
        attrs = {"Name": c["name"], "Type": "0", "Start": f"{c['time'] + offset:.3f}", "Num": str(c["num"])}
        if c["num"] >= 0 and c.get("section") in COLORS:
            r, g, b = COLORS[c["section"]]
            attrs.update(Red=str(r), Green=str(g), Blue=str(b))
        ET.SubElement(t, "POSITION_MARK", **attrs)
    tracks = coll.findall("TRACK")
    coll.set("Entries", str(len(tracks)))

    old = root.find("PLAYLISTS")
    if old is not None:
        root.remove(old)
    pl = ET.SubElement(root, "PLAYLISTS")
    node_root = ET.SubElement(pl, "NODE", Type="0", Name="ROOT", Count="1")
    node = ET.SubElement(node_root, "NODE", Name=playlist, Type="1", KeyType="0", Entries=str(len(tracks)))
    for tr in tracks:
        ET.SubElement(node, "TRACK", Key=tr.get("TrackID"))

    ET.indent(tree)
    tree.write(xml_path, encoding="UTF-8", xml_declaration=True)
    return xml_path
