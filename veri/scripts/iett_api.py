"""İETT / İBB açık veri SOAP servisleri için küçük yardımcı modül (sadece standart kütüphane).

Servisler anahtar istemez. Hepsi https://api.ibb.gov.tr/iett/... altında SOAP 1.1 (.asmx)
ve cevap gövdesinde JSON metin döner (`..._json` metotları).
"""
import json
import re
import ssl
import time
import urllib.request
from html import unescape

BASE = "https://api.ibb.gov.tr/iett"

SERVISLER = {
    # canlı
    "GetHatOtoKonum_json": "/FiloDurum/SeferGerceklesme.asmx",      # HatKodu -> hattaki araçların anlık konumu
    "GetFiloAracKonum_json": "/FiloDurum/SeferGerceklesme.asmx",    # () -> tüm filonun anlık konumu
    "GetDuyurular_json": "/UlasimDinamikVeri/Duyurular.asmx",       # () -> iptal/aksama duyuruları
    "GetKazaLokasyon_json": "/FiloDurum/SeferGerceklesme.asmx",
    # günlük / arşiv
    "GetIettYolculukHat_json": "/ibb/ibb360.asmx",                  # Tarih=YYYY-MM-DD -> en yoğun 50 hattın günlük yolculuk sayısı
    "GetIettArsivGorev_json": "/ibb/ibb360.asmx",                   # Tarih=YYYYMMDD -> o günkü tüm seferler (plan vs gerçekleşen)
    # statik
    "GetPlanlananSeferSaati_json": "/UlasimAnaVeri/PlanlananSeferSaati.asmx",  # HatKodu
    "GetHat_json": "/UlasimAnaVeri/HatDurakGuzergah.asmx",          # HatKodu
    "GetDurak_json": "/UlasimAnaVeri/HatDurakGuzergah.asmx",        # DurakKodu
    "DurakDetay_GYY": "/ibb/ibb.asmx",                              # hat_kodu -> sıralı durak listesi (XML)
    "GetStopLines_json": "/ibb/ibb.asmx",                           # stopCode
}

HATLAR = ["34", "34A", "34AS", "34B", "34BZ", "34C", "34G", "34Z", "500T", "14M", "15F"]
HAT_RE = re.compile(r"^(34[A-Z]*|500T|14M|15F)$")

_CTX = ssl.create_default_context()


def soap(method: str, timeout: int = 60, retries: int = 3, **params):
    """SOAP çağrısı yapar, *Result içeriğini (JSON ise parse edilmiş) döndürür."""
    path = SERVISLER[method]
    args = "".join(f"<{k}>{v}</{k}>" for k, v in params.items())
    body = (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>'
        f'<{method} xmlns="http://tempuri.org/">{args}</{method}>'
        "</soap:Body></soap:Envelope>"
    ).encode("utf-8")
    req = urllib.request.Request(
        BASE + path,
        data=body,
        headers={"Content-Type": "text/xml; charset=utf-8", "SOAPAction": f'"http://tempuri.org/{method}"'},
    )
    last = None
    for a in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=_CTX) as r:
                txt = r.read().decode("utf-8")
            m = re.search(r"Result>([\s\S]*)</\w+Result>", txt)
            if not m:
                return None
            inner = unescape(m.group(1))
            if inner.lstrip().startswith(("[", "{")):
                return json.loads(inner)
            return inner
        except Exception as e:  # ağ kopması, 500 vs.
            last = e
            time.sleep(2 * (a + 1))
    raise RuntimeError(f"{method} {params} başarısız: {last}")


def xml_tablo(xml: str):
    """DurakDetay_GYY gibi <NewDataSet><Table>..</Table> cevaplarını dict listesine çevirir."""
    return [dict(re.findall(r"<(\w+)>([^<]*)</\1>", t)) for t in re.findall(r"<Table>([\s\S]*?)</Table>", xml or "")]


def net_tarih(s):
    """'/Date(1795899600000)/' -> epoch saniye (UTC)."""
    m = re.search(r"\((\d+)", s or "")
    return int(m.group(1)) / 1000 if m else None


def open_meteo_simdi(lat, lon):
    url = (
        "https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s&timezone=Europe%%2FIstanbul"
        "&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,"
        "wind_speed_10m,weather_code,cloud_cover" % (lat, lon)
    )
    with urllib.request.urlopen(url, timeout=30, context=_CTX) as r:
        return json.loads(r.read())["current"]
