"""
Process raw OpenFlights, OurAirports, and Natural Earth datasets into clean,
compact, offline-ready JavaScript data bundles under data/.
"""
import csv
import json
import math
import os
from collections import defaultdict

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_DIR = os.path.join(BASE_DIR, "raw_data")
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# 1. Country ISO / Region / Chinese Names Mapping
# ---------------------------------------------------------------------------
COUNTRY_NAME_TO_ISO = {
    "Taiwan": "TW",
    "Japan": "JP",
    "South Korea": "KR",
    "Republic of Korea": "KR",
    "Korea, South": "KR",
    "North Korea": "KP",
    "China": "CN",
    "Hong Kong": "HK",
    "Hong Kong SAR of China": "HK",
    "Macau": "MO",
    "Macao": "MO",
    "Singapore": "SG",
    "Thailand": "TH",
    "Malaysia": "MY",
    "Vietnam": "VN",
    "Philippines": "PH",
    "Indonesia": "ID",
    "India": "IN",
    "Cambodia": "KH",
    "Laos": "LA",
    "Myanmar": "MM",
    "Burma": "MM",
    "Brunei": "BN",
    "Sri Lanka": "LK",
    "Nepal": "NP",
    "Bangladesh": "BD",
    "Pakistan": "PK",
    "Maldives": "MV",
    "Mongolia": "MN",
    "United States": "US",
    "ALASKA": "US",
    "Canada": "CA",
    "Mexico": "MX",
    "United Kingdom": "GB",
    "France": "FR",
    "Germany": "DE",
    "Netherlands": "NL",
    "Switzerland": "CH",
    "Austria": "AT",
    "Italy": "IT",
    "Spain": "ES",
    "Portugal": "PT",
    "Belgium": "BE",
    "Ireland": "IE",
    "Sweden": "SE",
    "Norway": "NO",
    "Denmark": "DK",
    "Finland": "FI",
    "Iceland": "IS",
    "Poland": "PL",
    "Czech Republic": "CZ",
    "Czechia": "CZ",
    "Hungary": "HU",
    "Greece": "GR",
    "Turkey": "TR",
    "Russia": "RU",
    "Russian Federation": "RU",
    "Ukraine": "UA",
    "Romania": "RO",
    "Croatia": "HR",
    "Serbia": "RS",
    "Bulgaria": "BG",
    "Luxembourg": "LU",
    "Malta": "MT",
    "Cyprus": "CY",
    "United Arab Emirates": "AE",
    "Qatar": "QA",
    "Saudi Arabia": "SA",
    "Israel": "IL",
    "Jordan": "JO",
    "Oman": "OM",
    "Bahrain": "BH",
    "Kuwait": "KW",
    "Egypt": "EG",
    "Morocco": "MA",
    "South Africa": "ZA",
    "Kenya": "KE",
    "Ethiopia": "ET",
    "Nigeria": "NG",
    "Australia": "AU",
    "New Zealand": "NZ",
    "Fiji": "FJ",
    "Guam": "GU",
    "Brazil": "BR",
    "Argentina": "AR",
    "Chile": "CL",
    "Colombia": "CO",
    "Peru": "PE",
    "Panama": "PA",
    "Costa Rica": "CR",
    "Ecuador": "EC",
    "Kazakhstan": "KZ",
    "Uzbekistan": "UZ",
}

ISO_TO_COUNTRY_INFO = {
    "TW": ("Taiwan", "台灣", "EA"),
    "JP": ("Japan", "日本", "EA"),
    "KR": ("South Korea", "韓國", "EA"),
    "CN": ("China", "中國", "EA"),
    "HK": ("Hong Kong", "香港", "EA"),
    "MO": ("Macau", "澳門", "EA"),
    "MN": ("Mongolia", "蒙古", "EA"),
    "SG": ("Singapore", "新加坡", "SEA"),
    "TH": ("Thailand", "泰國", "SEA"),
    "MY": ("Malaysia", "馬來西亞", "SEA"),
    "VN": ("Vietnam", "越南", "SEA"),
    "PH": ("Philippines", "菲律賓", "SEA"),
    "ID": ("Indonesia", "印尼", "SEA"),
    "KH": ("Cambodia", "柬埔寨", "SEA"),
    "LA": ("Laos", "寮國", "SEA"),
    "MM": ("Myanmar", "緬甸", "SEA"),
    "BN": ("Brunei", "汶萊", "SEA"),
    "IN": ("India", "印度", "SA"),
    "LK": ("Sri Lanka", "斯里蘭卡", "SA"),
    "NP": ("Nepal", "尼泊爾", "SA"),
    "MV": ("Maldives", "馬爾地夫", "SA"),
    "BD": ("Bangladesh", "孟加拉", "SA"),
    "PK": ("Pakistan", "巴基斯坦", "SA"),
    "AU": ("Australia", "澳洲", "OC"),
    "NZ": ("New Zealand", "紐西蘭", "OC"),
    "FJ": ("Fiji", "斐濟", "OC"),
    "GU": ("Guam", "關島", "OC"),
    "US": ("United States", "美國", "NA"),
    "CA": ("Canada", "加拿大", "NA"),
    "MX": ("Mexico", "墨西哥", "NA"),
    "GB": ("United Kingdom", "英國", "EU"),
    "FR": ("France", "法國", "EU"),
    "DE": ("Germany", "德國", "EU"),
    "NL": ("Netherlands", "荷蘭", "EU"),
    "CH": ("Switzerland", "瑞士", "EU"),
    "AT": ("Austria", "奧地利", "EU"),
    "IT": ("Italy", "義大利", "EU"),
    "ES": ("Spain", "西班牙", "EU"),
    "PT": ("Portugal", "葡萄牙", "EU"),
    "BE": ("Belgium", "比利時", "EU"),
    "IE": ("Ireland", "愛爾蘭", "EU"),
    "SE": ("Sweden", "瑞典", "EU"),
    "NO": ("Norway", "挪威", "EU"),
    "DK": ("Denmark", "丹麥", "EU"),
    "FI": ("Finland", "芬蘭", "EU"),
    "IS": ("Iceland", "冰島", "EU"),
    "PL": ("Poland", "波蘭", "EU"),
    "CZ": ("Czechia", "捷克", "EU"),
    "HU": ("Hungary", "匈牙利", "EU"),
    "GR": ("Greece", "希臘", "EU"),
    "TR": ("Turkey", "土耳其", "EU"),
    "RU": ("Russia", "俄羅斯", "EU"),
    "RO": ("Romania", "羅馬尼亞", "EU"),
    "HR": ("Croatia", "克羅埃西亞", "EU"),
    "AE": ("United Arab Emirates", "阿聯酋", "ME"),
    "QA": ("Qatar", "卡達", "ME"),
    "SA": ("Saudi Arabia", "沙烏地阿拉伯", "ME"),
    "IL": ("Israel", "以色列", "ME"),
    "JO": ("Jordan", "約旦", "ME"),
    "OM": ("Oman", "阿曼", "ME"),
    "BH": ("Bahrain", "巴林", "ME"),
    "KW": ("Kuwait", "科威特", "ME"),
    "EG": ("Egypt", "埃及", "AF"),
    "MA": ("Morocco", "摩洛哥", "AF"),
    "ZA": ("South Africa", "南非", "AF"),
    "KE": ("Kenya", "肯亞", "AF"),
    "ET": ("Ethiopia", "衣索比亞", "AF"),
    "BR": ("Brazil", "巴西", "LATAM"),
    "AR": ("Argentina", "阿根廷", "LATAM"),
    "CL": ("Chile", "智利", "LATAM"),
    "CO": ("Colombia", "哥倫比亞", "LATAM"),
    "PE": ("Peru", "秘魯", "LATAM"),
    "PA": ("Panama", "巴拿馬", "LATAM"),
    "CR": ("Costa Rica", "哥斯大黎加", "LATAM"),
}

CONTINENT_TO_REGION = {
    "AS": "ASIA",
    "EU": "EU",
    "NA": "NA",
    "SA": "LATAM",
    "AF": "AF",
    "OC": "OC",
    "AN": "OC",
}

# Bilingual Traditional Chinese search aliases for major airports/cities
AIRPORT_ZH = {
    # Taiwan
    "TPE": "台北 桃園 台灣桃園國際機場",
    "TSA": "台北 松山 台北松山機場",
    "KHH": "高雄 小港 高雄國際機場",
    "RMQ": "台中 清泉崗 台中機場",
    "TNN": "台南 台南機場",
    "HUN": "花蓮 花蓮機場",
    "TTT": "台東 豐年 台東機場",
    "MZG": "澎湖 馬公 澎湖機場",
    "KNH": "金門 尚義 金門機場",
    "LZN": "馬祖 南竿",
    "MFK": "馬祖 北竿",
    "CYI": "嘉義 水上",
    "GNI": "綠島",
    "KYD": "蘭嶼",
    "CMJ": "七美",
    "WOT": "望安",
    # Japan
    "HND": "東京 羽田 東京羽田機場",
    "NRT": "東京 成田 成田國際機場",
    "KIX": "大阪 關西 關西國際機場",
    "ITM": "大阪 伊丹 大阪國際機場",
    "UKB": "神戶 神戶機場",
    "NGO": "名古屋 中部 中部國際機場",
    "NKM": "名古屋 小牧",
    "CTS": "札幌 新千歲 北海道",
    "OKD": "札幌 丘珠 北海道",
    "HKD": "函館 北海道",
    "AKJ": "旭川 北海道",
    "OBO": "帶廣 北海道",
    "KUH": "釧路 北海道",
    "MMB": "女滿別 北海道",
    "FUK": "福岡 九州",
    "OKA": "沖繩 那霸 那霸機場",
    "ISG": "石垣島 沖繩",
    "MMY": "宮古島 沖繩",
    "SDJ": "仙台 東北",
    "HIJ": "廣島",
    "OKJ": "岡山",
    "TAK": "高松 四國 香川",
    "MYJ": "松山 四國 愛媛",
    "KCZ": "高知 四國",
    "KOJ": "鹿兒島 九州",
    "KMJ": "熊本 九州",
    "NGS": "長崎 九州",
    "OIT": "大分 九州",
    "KMI": "宮崎 九州",
    "KKJ": "北九州",
    "HSG": "佐賀 九州",
    "KMQ": "小松 金澤 北陸",
    "TOY": "富山 北陸",
    "KIJ": "新潟",
    "AOJ": "青森 東北",
    "AXT": "秋田 東北",
    "HNA": "花卷 岩手",
    "FSZ": "靜岡 富士山",
    "IBR": "茨城",
    "YGJ": "米子 鳥取",
    "IZO": "出雲 島根",
    # East & SE Asia
    "ICN": "首爾 仁川 仁川國際機場",
    "GMP": "首爾 金浦 金浦機場",
    "PUS": "釜山 金海",
    "CJU": "濟州 濟州島",
    "TAE": "大邱",
    "CJJ": "清州",
    "HKG": "香港 赤鱲角 香港國際機場",
    "MFM": "澳門 澳門國際機場",
    "PVG": "上海 浦東",
    "SHA": "上海 虹橋",
    "PEK": "北京 首都",
    "PKX": "北京 大興",
    "CAN": "廣州 白雲",
    "SZX": "深圳 寶安",
    "CTU": "成都 雙流",
    "TFU": "成都 天府",
    "CKG": "重慶 江北",
    "HGH": "杭州 蕭山",
    "NKG": "南京 祿口",
    "XIY": "西安 咸陽",
    "XMN": "廈門 高崎",
    "TAO": "青島 膠東",
    "WUH": "武漢 天河",
    "FOC": "福州 長樂",
    "SIN": "新加坡 樟宜 新加坡樟宜機場",
    "BKK": "曼谷 素萬那普",
    "DMK": "曼谷 廊曼",
    "CNX": "清邁 泰國",
    "HKT": "普吉島 泰國",
    "KUL": "吉隆坡 馬來西亞",
    "PEN": "檳城 馬來西亞",
    "BKI": "亞庇 沙巴 馬來西亞",
    "SGN": "胡志明市 西貢 越南",
    "HAN": "河內 越南",
    "DAD": "峴港 越南",
    "PQC": "富國島 越南",
    "MNL": "馬尼拉 菲律賓",
    "CEB": "宿霧 菲律賓",
    "CRK": "克拉克 菲律賓",
    "CGK": "雅加達 印尼",
    "DPS": "峇里島 登巴薩 印尼",
    "PNH": "金邊 柬埔寨",
    "REP": "暹粒 吳哥窟",
    "RGN": "仰光 緬甸",
    "BWN": "汶萊 斯里巴加灣",
    "DEL": "德里 新德里 印度",
    "BOM": "孟買 印度",
    "BLR": "班加羅爾 印度",
    "MLE": "馬列 馬爾地夫",
    "CMB": "可倫坡 斯里蘭卡",
    "KTM": "加德滿都 尼泊爾",
    # Oceania
    "SYD": "雪梨 悉尼 澳洲",
    "MEL": "墨爾本 澳洲",
    "BNE": "布里斯本 澳洲",
    "PER": "伯斯 澳洲",
    "ADL": "阿德萊德 澳洲",
    "AKL": "奧克蘭 紐西蘭",
    "CHC": "基督城 紐西蘭",
    "ZQN": "皇后鎮 紐西蘭",
    "GUM": "關島",
    "NAN": "楠迪 斐濟",
    # North America
    "LAX": "洛杉磯 美國",
    "SFO": "舊金山 三藩市 美國",
    "SJC": "聖荷西 矽谷 美國",
    "ONT": "安大略 洛杉磯 美國",
    "SEA": "西雅圖 美國",
    "JFK": "紐約 甘迺迪 美國",
    "EWR": "紐約 紐華克 美國",
    "LGA": "紐約 拉瓜地亞 美國",
    "ORD": "芝加哥 歐海爾 美國",
    "BOS": "波士頓 美國",
    "IAD": "華盛頓 杜勒斯 美國",
    "DCA": "華盛頓 雷根 美國",
    "DFW": "達拉斯 美國",
    "IAH": "休士頓 美國",
    "ATL": "亞特蘭大 美國",
    "MIA": "邁阿密 美國",
    "LAS": "拉斯維加斯 美國",
    "DEN": "丹佛 美國",
    "PHX": "鳳凰城 美國",
    "HNL": "檀香山 夏威夷 火奴魯魯 美國",
    "ANC": "安克拉治 阿拉斯加 美國",
    "YVR": "溫哥華 加拿大",
    "YYZ": "多倫多 加拿大",
    "YUL": "蒙特婁 加拿大",
    "YYC": "卡加利 加拿大",
    "MEX": "墨西哥城 墨西哥",
    "CUN": "坎昆 墨西哥",
    # Europe
    "LHR": "倫敦 希斯洛 英國",
    "LGW": "倫敦 蓋特威克 英國",
    "STN": "倫敦 史坦斯特 英國",
    "LCY": "倫敦 城市機場 英國",
    "MAN": "曼徹斯特 英國",
    "EDI": "愛丁堡 蘇格蘭 英國",
    "CDG": "巴黎 戴高樂 法國",
    "ORY": "巴黎 奧利 法國",
    "NCE": "尼斯 法國",
    "FRA": "法蘭克福 德國",
    "MUC": "慕尼黑 德國",
    "BER": "柏林 布蘭登堡 德國",
    "HAM": "漢堡 德國",
    "DUS": "杜塞道夫 德國",
    "AMS": "阿姆斯特丹 史基浦 荷蘭",
    "ZRH": "蘇黎世 瑞士",
    "GVA": "日內瓦 瑞士",
    "VIE": "維也納 奧地利",
    "FCO": "羅馬 費米奇諾 義大利",
    "MXP": "米蘭 馬爾彭薩 義大利",
    "VCE": "威尼斯 義大利",
    "MAD": "馬德里 西班牙",
    "BCN": "巴塞隆納 西班牙",
    "LIS": "里斯本 葡萄牙",
    "BRU": "布魯塞爾 比利時",
    "DUB": "都柏林 愛爾蘭",
    "CPH": "哥本哈根 丹麥",
    "ARN": "斯德哥爾摩 瑞典",
    "OSL": "奧斯陸 挪威",
    "HEL": "赫爾辛基 芬蘭",
    "KEF": "雷克雅維克 冰島",
    "PRG": "布拉格 捷克",
    "WAW": "華沙 波蘭",
    "BUD": "布達佩斯 匈牙利",
    "ATH": "雅典 希臘",
    "IST": "伊斯坦堡 土耳其",
    "SAW": "伊斯坦堡 薩比哈 土耳其",
    # Middle East / Africa / South America
    "DXB": "杜拜 阿聯酋",
    "AUH": "阿布達比 阿聯酋",
    "DOH": "多哈 卡達",
    "RUH": "利雅德 沙烏地阿拉伯",
    "JED": "吉達 沙烏地阿拉伯",
    "TLV": "特拉維夫 以色列",
    "CAI": "開羅 埃及",
    "CMN": "卡薩布蘭卡 摩洛哥",
    "JNB": "約翰尼斯堡 南非",
    "CPT": "開普敦 南非",
    "ADD": "阿迪斯阿貝巴 衣索比亞",
    "GRU": "聖保羅 巴西",
    "GIG": "里約熱內盧 巴西",
    "EZE": "布宜諾斯艾利斯 阿根廷",
    "SCL": "聖地牙哥 智利",
    "BOG": "波哥大 哥倫比亞",
    "LIM": "利馬 秘魯",
}

# ---------------------------------------------------------------------------
# 2. Load Raw Routes First (for hub scores & active airline deduplication)
# ---------------------------------------------------------------------------
DEFUNCT_AIRLINES = {
    "GE",  # TransAsia Airways
    "JW",  # Vanilla Air (merged into Peach MM)
    "US",  # US Airways (merged into AA)
    "AB",  # Air Berlin
    "9W",  # Jet Airways
    "KA",  # Cathay Dragon
    "WW",  # WOW air
    "ZB",  # Monarch
    "HG",  # Niki
    "4U",  # Germanwings
    "VX",  # Virgin America (merged into AS)
    "FL",  # AirTran
    "CO",  # Continental (merged into UA)
    "NW",  # Northwest (merged into DL)
    "BD",  # bmi
    "UN",  # Transaero
    "IG",  # Air Italy
    "DJ",  # AirAsia Japan (defunct)
    "FE",  # Far Eastern Air Transport
    "BE",  # Flybe
    "MT",  # Thomas Cook
    "O6",  # Avianca Brazil
    "9K",  # Keep? Cape Air is active! Don't put 9K here.
}
# Remove accidental entries if any
DEFUNCT_AIRLINES.discard("9K")

# Remap old IATA codes in routes.dat where carrier rebranded cleanly
ROUTE_AIRLINE_REMAP = {
    "TZ": "TR",  # Scoot old code -> TR
    "JW": "MM",  # Vanilla Air -> Peach Aviation
}

raw_routes_operating = defaultdict(set)
airport_route_degree = defaultdict(int)
airline_route_count = defaultdict(int)
route_equipment_map = defaultdict(set)

with open(os.path.join(RAW_DIR, "routes.dat"), encoding="utf-8") as f:
    for r in csv.reader(f):
        if len(r) < 9:
            continue
        al, _al_id, src, _src_id, dst, _dst_id, codeshare, stops, equip = r[:9]
        if stops != "0":
            continue
        if len(al) != 2 or len(src) != 3 or len(dst) != 3:
            continue
        if src == dst:
            continue
        al = ROUTE_AIRLINE_REMAP.get(al, al)
        if al in DEFUNCT_AIRLINES:
            continue
        if codeshare == "Y":
            continue
        # Fix Kingfisher India routes under IT so Tigerair Taiwan doesn't appear on Indian domestic routes!
        if al == "IT":
            continue
        raw_routes_operating[f"{src}-{dst}"].add(al)
        airport_route_degree[src] += 1
        airport_route_degree[dst] += 1
        airline_route_count[al] += 1
        if equip:
            for e in equip.split():
                route_equipment_map[f"{src}-{dst}"].add(e)

# ---------------------------------------------------------------------------
# 3. Build Clean Global Airports Dataset (OpenFlights + OurAirports merge)
# ---------------------------------------------------------------------------
of_airports = {}
with open(os.path.join(RAW_DIR, "airports.dat"), encoding="utf-8") as f:
    for r in csv.reader(f):
        if len(r) < 12:
            continue
        iata = r[4].strip().upper()
        if len(iata) != 3 or not iata.isalpha():
            continue
        try:
            lat = float(r[6])
            lon = float(r[7])
        except ValueError:
            continue
        try:
            tz_off = float(r[9]) if r[9] != "\\N" else round(lon / 15.0)
        except ValueError:
            tz_off = round(lon / 15.0)
        tz_name = r[11] if r[11] != "\\N" else ""
        of_airports[iata] = {
            "name": r[1].strip(),
            "city": r[2].strip(),
            "country": r[3].strip(),
            "icao": r[5].strip() if r[5] != "\\N" else "",
            "lat": lat,
            "lon": lon,
            "tz": tz_off,
            "tzName": tz_name,
        }

# Load OurAirports to get accurate active status, size type, ISO country, and modern airports
airports_merged = {}
oa_by_iata = {}
with open(os.path.join(RAW_DIR, "ourairports_airports.csv"), encoding="utf-8") as f:
    for r in csv.DictReader(f):
        iata = (r.get("iata_code") or "").strip().upper()
        if len(iata) != 3 or not iata.isalpha():
            continue
        atype = r.get("type", "")
        if atype == "closed":
            continue
        if atype not in ("large_airport", "medium_airport", "small_airport"):
            continue
        # If multiple entries share IATA (rare), prefer large > medium > scheduled
        prev = oa_by_iata.get(iata)
        score = (3 if atype == "large_airport" else 2 if atype == "medium_airport" else 1) + (
            1 if r.get("scheduled_service") == "yes" else 0
        )
        if prev and prev["_score"] >= score:
            continue
        r["_score"] = score
        oa_by_iata[iata] = r

# Build final airports set:
# Include every OurAirports large/medium airport, plus small_airport with scheduled service or OpenFlights routes
all_iata_candidates = set(oa_by_iata.keys())
for iata in of_airports:
    # Include OpenFlights airports with routes even if missing in OurAirports (unless explicitly closed)
    if airport_route_degree.get(iata, 0) > 0 and iata not in all_iata_candidates:
        all_iata_candidates.add(iata)

# Explicitly skip known retired IATA codes that were replaced or closed
RETIRED_AIRPORTS = {"TXL", "SXF", "ISL", "QPG"}

final_airports = []
airport_iso_map = {}

for iata in sorted(all_iata_candidates):
    if iata in RETIRED_AIRPORTS:
        continue
    oa = oa_by_iata.get(iata)
    of = of_airports.get(iata)

    if oa:
        atype = oa.get("type", "")
        sched = oa.get("scheduled_service") == "yes"
        deg = airport_route_degree.get(iata, 0)
        # Filter out non-commercial small private strips unless they have scheduled service or routes
        if atype == "small_airport" and not sched and deg == 0:
            continue
        try:
            lat = round(float(oa["latitude_deg"]), 4)
            lon = round(float(oa["longitude_deg"]), 4)
        except (ValueError, KeyError):
            if not of:
                continue
            lat, lon = round(of["lat"], 4), round(of["lon"], 4)

        iso = (oa.get("iso_country") or "").strip().upper()
        continent = (oa.get("continent") or "").strip().upper()
        oa_name = (oa.get("name") or "").strip()
        oa_city = (oa.get("municipality") or "").strip()

        # Prefer cleaner OpenFlights city/name if OurAirports municipality is blank,
        # but for modern airports like IST / BER / PKX / TFU prefer OurAirports name
        if of and iata not in ("IST", "BER", "PKX", "TFU", "NLU"):
            name = of["name"] or oa_name
            city = of["city"] or oa_city
            tz_off = of["tz"]
            tz_name = of["tzName"]
        else:
            name = oa_name or (of["name"] if of else iata)
            city = oa_city or (of["city"] if of else "")
            tz_off = of["tz"] if of else round(lon / 15.0)
            tz_name = of["tzName"] if of else ""

        size_code = "L" if atype == "large_airport" else ("M" if atype == "medium_airport" else "S")
    else:
        lat = round(of["lat"], 4)
        lon = round(of["lon"], 4)
        name = of["name"]
        city = of["city"]
        tz_off = of["tz"]
        tz_name = of["tzName"]
        iso = COUNTRY_NAME_TO_ISO.get(of["country"], "")
        continent = ""
        size_code = "M" if airport_route_degree.get(iata, 0) >= 6 else "S"

    # Special timezone fixes for modern airports missing from OpenFlights
    MODERN_TZ = {
        "PKX": (8.0, "Asia/Shanghai"),
        "TFU": (8.0, "Asia/Shanghai"),
        "BER": (1.0, "Europe/Berlin"),
        "IST": (3.0, "Europe/Istanbul"),
        "NLU": (-6.0, "America/Mexico_City"),
    }
    if iata in MODERN_TZ:
        tz_off, tz_name = MODERN_TZ[iata]

    # Normalize country name & region
    if iso in ISO_TO_COUNTRY_INFO:
        country_en, country_zh, region = ISO_TO_COUNTRY_INFO[iso]
    else:
        country_en = (of["country"] if of else iso) or iso
        country_zh = ""
        region = CONTINENT_TO_REGION.get(continent, "OTHER")

    deg = airport_route_degree.get(iata, 0)
    # Hub score prioritizes major international hubs cleanly in search
    size_bonus = 60 if size_code == "L" else (20 if size_code == "M" else 0)
    hub_score = deg + size_bonus
    # Boost modern hubs whose OpenFlights routes.dat degree is undercounted
    MODERN_HUB_BOOST = {"PKX": 220, "TFU": 180, "BER": 160, "IST": 320, "HND": 240, "TPE": 220, "NRT": 220, "KIX": 180, "ICN": 240, "SIN": 240, "HKG": 220, "TSA": 90}
    hub_score += MODERN_HUB_BOOST.get(iata, 0)

    zh_alias = AIRPORT_ZH.get(iata, "")
    if country_zh and country_zh not in zh_alias:
        zh_alias = f"{zh_alias} {country_zh}".strip()

    airport_iso_map[iata] = iso

    # Tuple schema:
    # [0:iata, 1:name, 2:city, 3:countryEn, 4:iso, 5:region, 6:lat, 7:lon, 8:tzOffset, 9:tzName, 10:hubScore, 11:size, 12:zh]
    final_airports.append([
        iata,
        name,
        city,
        country_en,
        iso,
        region,
        lat,
        lon,
        tz_off,
        tz_name,
        hub_score,
        size_code,
        zh_alias,
    ])

# Sort by hub_score descending so top results appear naturally fast
final_airports.sort(key=lambda x: (-x[10], x[0]))
valid_airport_set = {a[0] for a in final_airports}

# ---------------------------------------------------------------------------
# 4. Build Clean, Modernized Global Airlines Dataset
# ---------------------------------------------------------------------------
# Curated overrides & modern active airlines (fixes OpenFlights 2014 collisions/stale names)
# Schema: iata -> (icao, name, zhName, iso, region, color, fleetGroup, intlCapable)
AIRLINE_OVERRIDES = {
    # Taiwan
    "BR": ("EVA", "EVA Air", "長榮航空", "TW", "EA", "#008651", "full_wide", True),
    "CI": ("CAL", "China Airlines", "中華航空", "TW", "EA", "#d82b5a", "full_wide", True),
    "JX": ("SJX", "STARLUX Airlines", "星宇航空", "TW", "EA", "#c8a464", "starlux", True),
    "IT": ("TTW", "Tigerair Taiwan", "台灣虎航", "TW", "EA", "#f5a623", "lcc_narrow", True),
    "B7": ("UIA", "UNI Air", "立榮航空", "TW", "EA", "#00875a", "regional_prop", False),
    "AE": ("MDA", "Mandarin Airlines", "華信航空", "TW", "EA", "#2b6cb0", "regional_prop", True),
    "DA": ("DAC", "Daily Air", "德安航空", "TW", "EA", "#38a169", "regional_prop", False),
    # Japan
    "JL": ("JAL", "Japan Airlines", "日本航空", "JP", "EA", "#cc0000", "jp_full", True),
    "NH": ("ANA", "All Nippon Airways", "全日空", "JP", "EA", "#00469b", "jp_full", True),
    "BC": ("SKY", "Skymark Airlines", "天馬航空", "JP", "EA", "#005bac", "b737_only", False),
    "MM": ("APJ", "Peach Aviation", "樂桃航空", "JP", "EA", "#c50084", "a320_only", True),
    "GK": ("JJP", "Jetstar Japan", "捷星日本", "JP", "EA", "#ff5115", "a320_only", True),
    "HD": ("ADO", "AIRDO", "北海道國際航空", "JP", "EA", "#007bc7", "jp_domestic_jet", False),
    "6J": ("SNJ", "Solaseed Air", "空之子航空", "JP", "EA", "#8cc63f", "b737_only", False),
    "7G": ("SFJ", "StarFlyer", "星悅航空", "JP", "EA", "#a0aec0", "a320_only", False),
    "JH": ("FDA", "Fuji Dream Airlines", "富士夢幻航空", "JP", "EA", "#e53e3e", "regional_jet", False),
    "NU": ("JTA", "Japan Transocean Air", "日本越洋航空", "JP", "EA", "#e02020", "b737_only", False),
    "ZG": ("TZP", "ZIPAIR Tokyo", "ZIPAIR", "JP", "EA", "#009944", "b787_only", True),
    "NQ": ("AJX", "AirJapan", "AirJapan 全日空集團", "JP", "EA", "#2c5282", "b787_only", True),
    "JD": ("CBJ", "Beijing Capital Airlines", "首都航空", "CN", "EA", "#c8102e", "full_wide", True),
    "FW": ("IBX", "IBEX Airlines", "IBEX航空", "JP", "EA", "#3182ce", "regional_jet", False),
    "OC": ("ORC", "Oriental Air Bridge", "東方空橋", "JP", "EA", "#00a3c4", "regional_prop", False),
    # Hong Kong & Macau
    "CX": ("CPA", "Cathay Pacific", "國泰航空", "HK", "EA", "#006564", "full_wide", True),
    "UO": ("HKE", "HK Express", "香港快運", "HK", "EA", "#7b2cbf", "a320_only", True),
    "HX": ("CRK", "Hong Kong Airlines", "香港航空", "HK", "EA", "#c8102e", "full_wide", True),
    "HB": ("HGB", "Greater Bay Airlines", "大灣區航空", "HK", "EA", "#2b6cb0", "b737_only", True),
    "NX": ("AMU", "Air Macau", "澳門航空", "MO", "EA", "#e53e3e", "a320_only", True),
    # South Korea
    "KE": ("KAL", "Korean Air", "大韓航空", "KR", "EA", "#0080c6", "full_wide", True),
    "OZ": ("AAR", "Asiana Airlines", "韓亞航空", "KR", "EA", "#d71920", "full_wide", True),
    "7C": ("JJA", "Jeju Air", "濟州航空", "KR", "EA", "#ff5a00", "b737_only", True),
    "LJ": ("JNA", "Jin Air", "真航空", "KR", "EA", "#84bd00", "b737_only", True),
    "TW": ("TWB", "T'way Air", "德威航空", "KR", "EA", "#d22630", "lcc_wide", True),
    "BX": ("ABL", "Air Busan", "釜山航空", "KR", "EA", "#0055a5", "a320_only", True),
    "RS": ("ASV", "Air Seoul", "首爾航空", "KR", "EA", "#00b894", "a320_only", True),
    "ZE": ("ESR", "Eastar Jet", "易斯達航空", "KR", "EA", "#e53e3e", "b737_only", True),
    "YP": ("APZ", "Air Premia", "普雷米亞航空", "KR", "EA", "#1a365d", "b787_only", True),
    # China
    "CA": ("CCA", "Air China", "中國國際航空", "CN", "EA", "#c8102e", "full_wide", True),
    "MU": ("CES", "China Eastern Airlines", "中國東方航空", "CN", "EA", "#e60012", "full_wide", True),
    "CZ": ("CSN", "China Southern Airlines", "中國南方航空", "CN", "EA", "#008fd5", "full_wide", True),
    "HU": ("CHH", "Hainan Airlines", "海南航空", "CN", "EA", "#c8102e", "full_wide", True),
    "MF": ("CXA", "XiamenAir", "廈門航空", "CN", "EA", "#0066b3", "full_wide", True),
    "ZH": ("CSZ", "Shenzhen Airlines", "深圳航空", "CN", "EA", "#d71920", "full_narrow", True),
    "HO": ("DKH", "Juneyao Air", "吉祥航空", "CN", "EA", "#9b1c48", "full_wide", True),
    "9C": ("CQH", "Spring Airlines", "春秋航空", "CN", "EA", "#00a651", "a320_only", True),
    "3U": ("CSC", "Sichuan Airlines", "四川航空", "CN", "EA", "#d92027", "full_wide", True),
    # Southeast Asia
    "SQ": ("SIA", "Singapore Airlines", "新加坡航空", "SG", "SEA", "#f5a800", "sq_wide", True),
    "TR": ("TGW", "Scoot", "酷航", "SG", "SEA", "#ffe600", "lcc_wide", True),
    "TG": ("THA", "Thai Airways", "泰國國際航空", "TH", "SEA", "#6b2d8b", "full_wide", True),
    "FD": ("AIQ", "Thai AirAsia", "泰國亞洲航空", "TH", "SEA", "#e52020", "a320_only", True),
    "PG": ("BKP", "Bangkok Airways", "曼谷航空", "TH", "SEA", "#009cde", "full_narrow", True),
    "VZ": ("TVJ", "Thai Vietjet Air", "泰越捷航空", "TH", "SEA", "#ed1c24", "a320_only", True),
    "SL": ("TLM", "Thai Lion Air", "泰國獅子航空", "TH", "SEA", "#d61f26", "b737_only", True),
    "MH": ("MAS", "Malaysia Airlines", "馬來西亞航空", "MY", "SEA", "#003087", "full_wide", True),
    "AK": ("AXM", "AirAsia", "亞洲航空", "MY", "SEA", "#e52020", "a320_only", True),
    "D7": ("XAX", "AirAsia X", "全亞洲航空", "MY", "SEA", "#e52020", "a330_wide", True),
    "OD": ("MXD", "Batik Air Malaysia", "馬來西亞峇迪航空", "MY", "SEA", "#6b21a8", "b737_only", True),
    "VN": ("HVN", "Vietnam Airlines", "越南航空", "VN", "SEA", "#006980", "full_wide", True),
    "VJ": ("VJC", "VietJet Air", "越捷航空", "VN", "SEA", "#e31837", "lcc_wide", True),
    "QH": ("BAV", "Bamboo Airways", "越竹航空", "VN", "SEA", "#00a651", "full_narrow", True),
    "PR": ("PAL", "Philippine Airlines", "菲律賓航空", "PH", "SEA", "#0038a8", "full_wide", True),
    "5J": ("CEB", "Cebu Pacific", "宿霧太平洋航空", "PH", "SEA", "#ffd100", "lcc_wide", True),
    "GA": ("GIA", "Garuda Indonesia", "嘉魯達印尼航空", "ID", "SEA", "#005a8c", "full_wide", True),
    "ID": ("BTK", "Batik Air", "峇迪航空", "ID", "SEA", "#7c2d12", "full_narrow", True),
    "JT": ("LNI", "Lion Air", "獅子航空", "ID", "SEA", "#e11d48", "b737_only", True),
    "BI": ("RBA", "Royal Brunei Airlines", "汶萊皇家航空", "BN", "SEA", "#facc15", "full_wide", True),
    # South Asia
    "AI": ("AIC", "Air India", "印度航空", "IN", "SA", "#ed1c24", "full_wide", True),
    "6E": ("IGO", "IndiGo", "靛藍航空", "IN", "SA", "#1d4ed8", "a320_only", True),
    "QP": ("AKJ", "Akasa Air", "阿卡薩航空", "IN", "SA", "#f97316", "b737_only", True),
    "UL": ("ALK", "SriLankan Airlines", "斯里蘭卡航空", "LK", "SA", "#0284c7", "full_wide", True),
    # Oceania
    "QF": ("QFA", "Qantas", "澳洲航空", "AU", "OC", "#e40000", "full_wide", True),
    "VA": ("VOZ", "Virgin Australia", "維珍澳洲航空", "AU", "OC", "#cc0000", "b737_only", True),
    "JQ": ("JST", "Jetstar Airways", "捷星航空", "AU", "OC", "#ff5115", "lcc_wide", True),
    "NZ": ("ANZ", "Air New Zealand", "紐西蘭航空", "NZ", "OC", "#00a3ad", "full_wide", True),
    "FJ": ("FJI", "Fiji Airways", "斐濟航空", "FJ", "OC", "#b45309", "full_wide", True),
    # North America
    "UA": ("UAL", "United Airlines", "聯合航空", "US", "NA", "#005daa", "full_wide", True),
    "DL": ("DAL", "Delta Air Lines", "達美航空", "US", "NA", "#c8102e", "full_wide", True),
    "AA": ("AAL", "American Airlines", "美國航空", "US", "NA", "#0078d2", "full_wide", True),
    "WN": ("SWA", "Southwest Airlines", "西南航空", "US", "NA", "#304cb2", "b737_only", True),
    "AS": ("ASA", "Alaska Airlines", "阿拉斯加航空", "US", "NA", "#00426a", "b737_only", True),
    "B6": ("JBU", "JetBlue Airways", "捷藍航空", "US", "NA", "#003876", "a320_only", True),
    "HA": ("HAL", "Hawaiian Airlines", "夏威夷航空", "US", "NA", "#7c2d8a", "full_wide", True),
    "NK": ("NKS", "Spirit Airlines", "精神航空", "US", "NA", "#ffe600", "a320_only", True),
    "F9": ("FFT", "Frontier Airlines", "邊疆航空", "US", "NA", "#16a34a", "a320_only", True),
    "MX": ("MXY", "Breeze Airways", "微風航空", "US", "NA", "#0ea5e9", "regional_jet", False),
    "AC": ("ACA", "Air Canada", "加拿大航空", "CA", "NA", "#f01428", "full_wide", True),
    "WS": ("WJA", "WestJet", "西捷航空", "CA", "NA", "#0099a8", "full_wide", True),
    "PD": ("POE", "Porter Airlines", "波特航空", "CA", "NA", "#1e3a5f", "regional_jet", True),
    "AM": ("AMX", "Aeromexico", "墨西哥國際航空", "MX", "NA", "#0b2343", "full_wide", True),
    # Europe
    "BA": ("BAW", "British Airways", "英國航空", "GB", "EU", "#2e5c99", "full_wide", True),
    "VS": ("VIR", "Virgin Atlantic", "維珍航空", "GB", "EU", "#e10a0a", "full_wide", True),
    "U2": ("EZY", "easyJet", "易捷航空", "GB", "EU", "#ff6600", "a320_only", True),
    "FR": ("RYR", "Ryanair", "瑞安航空", "IE", "EU", "#073590", "b737_only", True),
    "EI": ("EIN", "Aer Lingus", "愛爾蘭航空", "IE", "EU", "#008250", "full_wide", True),
    "AF": ("AFR", "Air France", "法國航空", "FR", "EU", "#002157", "full_wide", True),
    "LH": ("DLH", "Lufthansa", "德國漢莎航空", "DE", "EU", "#f9b000", "full_wide", True),
    "EW": ("EWG", "Eurowings", "歐洲之翼", "DE", "EU", "#a01c58", "a320_only", True),
    "DE": ("CFG", "Condor", "神鷹航空", "DE", "EU", "#eab308", "full_wide", True),
    "KL": ("KLM", "KLM Royal Dutch Airlines", "荷蘭皇家航空", "NL", "EU", "#00a1de", "full_wide", True),
    "LX": ("SWR", "SWISS", "瑞士國際航空", "CH", "EU", "#e2001a", "full_wide", True),
    "OS": ("AUA", "Austrian Airlines", "奧地利航空", "AT", "EU", "#e2001a", "full_wide", True),
    "AZ": ("ITY", "ITA Airways", "義大利航空", "IT", "EU", "#0055a5", "full_wide", True),
    "IB": ("IBE", "Iberia", "伊比利亞航空", "ES", "EU", "#d7192d", "full_wide", True),
    "VY": ("VLG", "Vueling", "伏林航空", "ES", "EU", "#ffcc00", "a320_only", True),
    "UX": ("AEA", "Air Europa", "歐羅巴航空", "ES", "EU", "#0073cf", "full_wide", True),
    "TP": ("TAP", "TAP Air Portugal", "葡萄牙航空", "PT", "EU", "#009639", "full_wide", True),
    "SN": ("BEL", "Brussels Airlines", "布魯塞爾航空", "BE", "EU", "#003399", "full_wide", True),
    "SK": ("SAS", "SAS Scandinavian Airlines", "北歐航空", "SE", "EU", "#0046ad", "full_wide", True),
    "AY": ("FIN", "Finnair", "芬蘭航空", "FI", "EU", "#0b1560", "full_wide", True),
    "DY": ("NAX", "Norwegian", "挪威航空", "NO", "EU", "#d81939", "b737_only", True),
    "FI": ("ICE", "Icelandair", "冰島航空", "IS", "EU", "#003087", "full_narrow", True),
    "LO": ("LOT", "LOT Polish Airlines", "波蘭航空", "PL", "EU", "#1e3a8a", "full_wide", True),
    "W6": ("WZZ", "Wizz Air", "威茲航空", "HU", "EU", "#c6007e", "a320_only", True),
    "A3": ("AEE", "Aegean Airlines", "愛琴海航空", "GR", "EU", "#00338d", "a320_only", True),
    "TK": ("THY", "Turkish Airlines", "土耳其航空", "TR", "EU", "#e30a17", "full_wide", True),
    "PC": ("PGT", "Pegasus Airlines", "飛馬航空", "TR", "EU", "#ffb81c", "a320_only", True),
    # Middle East & Africa
    "EK": ("UAE", "Emirates", "阿聯酋航空", "AE", "ME", "#d71921", "ek_wide", True),
    "EY": ("ETD", "Etihad Airways", "阿提哈德航空", "AE", "ME", "#bd8b13", "full_wide", True),
    "FZ": ("FDB", "flydubai", "杜拜航空", "AE", "ME", "#0072ce", "b737_only", True),
    "QR": ("QTR", "Qatar Airways", "卡達航空", "QA", "ME", "#8a1538", "full_wide", True),
    "SV": ("SVA", "Saudia", "沙烏地阿拉伯航空", "SA", "ME", "#006c35", "full_wide", True),
    "LY": ("ELY", "EL AL", "以色列航空", "IL", "ME", "#0046ad", "full_wide", True),
    "RJ": ("RJA", "Royal Jordanian", "約旦皇家航空", "JO", "ME", "#a6192e", "full_wide", True),
    "WY": ("OMA", "Oman Air", "阿曼航空", "OM", "ME", "#006990", "full_wide", True),
    "GF": ("GFA", "Gulf Air", "海灣航空", "BH", "ME", "#b89650", "full_wide", True),
    "MS": ("MSR", "EgyptAir", "埃及航空", "EG", "AF", "#004b87", "full_wide", True),
    "AT": ("RAM", "Royal Air Maroc", "摩洛哥皇家航空", "MA", "AF", "#c1272d", "full_wide", True),
    "ET": ("ETH", "Ethiopian Airlines", "衣索比亞航空", "ET", "AF", "#009739", "full_wide", True),
    "KQ": ("KQA", "Kenya Airways", "肯亞航空", "KE", "AF", "#cc0000", "full_wide", True),
    "SA": ("SAA", "South African Airways", "南非航空", "ZA", "AF", "#007a4d", "full_wide", True),
    # Latin America
    "LA": ("LAN", "LATAM Airlines", "南美航空", "CL", "LATAM", "#e4002b", "full_wide", True),
    "AV": ("AVA", "Avianca", "哥倫比亞航空", "CO", "LATAM", "#da291c", "full_wide", True),
    "CM": ("CMP", "Copa Airlines", "巴拿馬航空", "PA", "LATAM", "#0055a5", "b737_only", True),
    "G3": ("GLO", "GOL Linhas Aéreas", "高爾航空", "BR", "LATAM", "#ff5a00", "b737_only", True),
    "AD": ("AZU", "Azul Brazilian Airlines", "藍色巴西航空", "BR", "LATAM", "#007bc2", "full_wide", True),
    "AR": ("ARG", "Aerolíneas Argentinas", "阿根廷航空", "AR", "LATAM", "#00a3e0", "full_wide", True),
}

# Parse OpenFlights airlines.dat and deduplicate by IATA
raw_airlines_by_iata = defaultdict(list)
with open(os.path.join(RAW_DIR, "airlines.dat"), encoding="utf-8") as f:
    for r in csv.reader(f):
        if len(r) < 8:
            continue
        al_id, name, alias, iata, icao, callsign, country, active = r[:8]
        iata = iata.strip().upper()
        if len(iata) != 2 or not iata.isalnum():
            continue
        if iata in DEFUNCT_AIRLINES:
            continue
        # Skip cargo/helicopter/charter duplicates when naming obviously indicates Cargo
        if "cargo" in name.lower() or "freight" in name.lower():
            continue
        raw_airlines_by_iata[iata].append({
            "id": al_id,
            "name": name.strip(),
            "icao": icao.strip().upper() if icao != "\\N" else "",
            "country": country.strip(),
            "active": active == "Y",
        })

# Build final airlines map
final_airlines = {}

# Add all curated overrides first
for iata, (icao, name, zh, iso, region, color, fleet, intl) in AIRLINE_OVERRIDES.items():
    rc = max(airline_route_count.get(iata, 0), 30 if intl else 12)
    final_airlines[iata] = [
        iata,
        icao,
        name,
        zh,
        iso,
        region,
        rc,
        color,
        fleet,
        1 if intl else 0,
    ]

# Add remaining active airlines from OpenFlights that appear in routes.dat (or are active with valid country)
for iata, candidates in raw_airlines_by_iata.items():
    if iata in final_airlines:
        continue
    rc = airline_route_count.get(iata, 0)
    # Only include non-curated airlines if they actually fly routes in routes.dat OR are clearly active with ICAO
    active_cands = [c for c in candidates if c["active"]]
    if not active_cands:
        continue
    if rc == 0:
        continue
    # Pick best candidate (prefer non-domestic-suffix, with valid ICAO and known country)
    best = sorted(
        active_cands,
        key=lambda c: (
            1 if c["country"] in COUNTRY_NAME_TO_ISO else 0,
            1 if len(c["icao"]) == 3 else 0,
            -len(c["name"]),
        ),
        reverse=True,
    )[0]
    iso = COUNTRY_NAME_TO_ISO.get(best["country"], "")
    if not iso:
        # Infer ISO from routes this airline operates (most frequent endpoint country)
        c_counts = defaultdict(int)
        for pair, als in raw_routes_operating.items():
            if iata in als:
                s, d = pair.split("-")
                if s in airport_iso_map:
                    c_counts[airport_iso_map[s]] += 1
                if d in airport_iso_map:
                    c_counts[airport_iso_map[d]] += 1
        if c_counts:
            iso = max(c_counts, key=c_counts.get)
    region = ISO_TO_COUNTRY_INFO[iso][2] if iso in ISO_TO_COUNTRY_INFO else "OTHER"
    # Guess whether international based on routes
    is_intl = False
    for pair, als in raw_routes_operating.items():
        if iata in als:
            s, d = pair.split("-")
            if airport_iso_map.get(s) != airport_iso_map.get(d):
                is_intl = True
                break
    fleet = "full_wide" if rc >= 120 else ("full_narrow" if rc >= 25 else "regional_jet")
    # Deterministic pleasant slate/sky color
    palette = ["#38bdf8", "#60a5fa", "#818cf8", "#34d399", "#fbbf24", "#f87171", "#2dd4bf", "#a78bfa"]
    color = palette[(ord(iata[0]) * 31 + ord(iata[1])) % len(palette)]
    final_airlines[iata] = [
        iata,
        best["icao"],
        best["name"],
        "",
        iso,
        region,
        rc,
        color,
        fleet,
        1 if is_intl else 0,
    ]

# ---------------------------------------------------------------------------
# 5. Modern Route Supplements (2020s major routes missing from 2014 OpenFlights)
# ---------------------------------------------------------------------------
MODERN_ROUTES = {
    # STARLUX Airlines (JX) real network
    "JX": [
        ("TPE", "NRT"), ("TPE", "KIX"), ("TPE", "FUK"), ("TPE", "CTS"), ("TPE", "OKA"),
        ("TPE", "NGO"), ("TPE", "SDJ"), ("TPE", "KMJ"), ("TPE", "HKD"), ("TPE", "TAK"),
        ("TPE", "HKG"), ("TPE", "MFM"), ("TPE", "SIN"), ("TPE", "BKK"), ("TPE", "CNX"),
        ("TPE", "SGN"), ("TPE", "HAN"), ("TPE", "DAD"), ("TPE", "PQC"), ("TPE", "KUL"),
        ("TPE", "PEN"), ("TPE", "MNL"), ("TPE", "CEB"), ("TPE", "CRK"), ("TPE", "CGK"),
        ("TPE", "LAX"), ("TPE", "SFO"), ("TPE", "SEA"), ("TPE", "ONT"),
        ("RMQ", "MFM"), ("RMQ", "DAD"), ("RMQ", "TAK"), ("RMQ", "OKA"),
    ],
    # Tigerair Taiwan (IT) real network
    "IT": [
        ("TPE", "NRT"), ("TPE", "HND"), ("TPE", "KIX"), ("TPE", "FUK"), ("TPE", "CTS"),
        ("TPE", "OKA"), ("TPE", "NGO"), ("TPE", "SDJ"), ("TPE", "OKJ"), ("TPE", "HKD"),
        ("TPE", "AKJ"), ("TPE", "HIJ"), ("TPE", "KMQ"), ("TPE", "KIJ"), ("TPE", "HSG"),
        ("TPE", "ICN"), ("TPE", "PUS"), ("TPE", "CJU"), ("TPE", "TAE"),
        ("TPE", "MFM"), ("TPE", "BKK"), ("TPE", "DMK"), ("TPE", "HKT"), ("TPE", "DAD"),
        ("KHH", "NRT"), ("KHH", "KIX"), ("KHH", "FUK"), ("KHH", "OKA"), ("KHH", "NGO"),
        ("KHH", "GMP"), ("KHH", "MFM"), ("KHH", "DAD"),
    ],
    # Peach Aviation (MM) key Taiwan & Japan routes
    "MM": [
        ("TPE", "HND"), ("TPE", "NRT"), ("TPE", "KIX"), ("TPE", "OKA"), ("TPE", "NGO"),
        ("KHH", "KIX"),
        ("NRT", "CTS"), ("NRT", "KIX"), ("NRT", "FUK"), ("NRT", "OKA"), ("NRT", "ISG"),
        ("KIX", "CTS"), ("KIX", "FUK"), ("KIX", "OKA"), ("KIX", "SDJ"), ("KIX", "ISG"), ("KIX", "KOJ"),
        ("NGO", "CTS"), ("NGO", "OKA"), ("NGO", "SDJ"),
    ],
    # Jetstar Japan (GK) key routes
    "GK": [
        ("TPE", "NRT"), ("TPE", "KIX"), ("TPE", "NGO"),
        ("NRT", "CTS"), ("NRT", "KIX"), ("NRT", "FUK"), ("NRT", "OKA"), ("NRT", "TAK"), ("NRT", "MYJ"), ("NRT", "KOJ"), ("NRT", "KMJ"), ("NRT", "OIT"), ("NRT", "NGS"), ("NRT", "AKJ"),
    ],
    # ZIPAIR Tokyo (ZG)
    "ZG": [
        ("NRT", "LAX"), ("NRT", "SFO"), ("NRT", "SJC"), ("NRT", "HNL"), ("NRT", "YVR"),
        ("NRT", "ICN"), ("NRT", "BKK"), ("NRT", "SIN"), ("NRT", "MNL"),
    ],
    # EVA Air & China Airlines modern key routes
    "BR": [
        ("TPE", "NRT"), ("TPE", "KIX"), ("TPE", "FUK"), ("TPE", "CTS"), ("TPE", "OKA"),
        ("TPE", "SDJ"), ("TPE", "KMQ"), ("TPE", "MYJ"), ("TSA", "HND"), ("KHH", "NRT"), ("KHH", "KIX"), ("KHH", "FUK"),
        ("TPE", "ICN"), ("TPE", "HKG"), ("TPE", "SIN"), ("TPE", "BKK"), ("TPE", "SGN"), ("TPE", "MNL"), ("TPE", "DPS"),
        ("TPE", "LAX"), ("TPE", "SFO"), ("TPE", "SEA"), ("TPE", "JFK"), ("TPE", "ORD"), ("TPE", "IAH"), ("TPE", "YVR"), ("TPE", "YYZ"),
        ("TPE", "LHR"), ("TPE", "CDG"), ("TPE", "AMS"), ("TPE", "VIE"), ("TPE", "MUC"), ("TPE", "MXP"),
        ("TPE", "BNE"),
    ],
    "CI": [
        ("TPE", "NRT"), ("TPE", "KIX"), ("TPE", "FUK"), ("TPE", "CTS"), ("TPE", "OKA"),
        ("TPE", "NGO"), ("TPE", "HIJ"), ("TPE", "TAK"), ("TPE", "KOJ"), ("TPE", "KMJ"),
        ("TSA", "HND"), ("KHH", "NRT"), ("KHH", "KIX"), ("KHH", "OKA"), ("KHH", "ICN"),
        ("TPE", "ICN"), ("TPE", "PUS"), ("TPE", "HKG"), ("TPE", "SIN"), ("TPE", "BKK"), ("TPE", "CNX"), ("TPE", "SGN"), ("TPE", "DPS"),
        ("TPE", "LAX"), ("TPE", "ONT"), ("TPE", "SFO"), ("TPE", "SEA"), ("TPE", "JFK"), ("TPE", "YVR"),
        ("TPE", "LHR"), ("TPE", "FRA"), ("TPE", "AMS"), ("TPE", "VIE"), ("TPE", "FCO"), ("TPE", "PRG"),
        ("TPE", "SYD"), ("TPE", "MEL"), ("TPE", "BNE"), ("TPE", "AKL"),
    ],
    # Taiwan domestic (UNI Air B7 & Mandarin AE)
    "B7": [
        ("TSA", "MZG"), ("TSA", "KNH"), ("TSA", "LZN"), ("TSA", "MFK"), ("TSA", "TTT"), ("TSA", "HUN"),
        ("RMQ", "MZG"), ("RMQ", "KNH"), ("RMQ", "LZN"),
        ("KHH", "MZG"), ("KHH", "KNH"), ("KHH", "HUN"),
        ("TNN", "MZG"), ("TNN", "KNH"), ("CYI", "MZG"), ("CYI", "KNH"),
    ],
    "AE": [
        ("TSA", "MZG"), ("TSA", "KNH"), ("TSA", "TTT"),
        ("RMQ", "MZG"), ("RMQ", "KNH"), ("RMQ", "HUN"),
        ("KHH", "MZG"), ("KHH", "KNH"), ("KHH", "HUN"),
    ],
    "DA": [
        ("TTT", "GNI"), ("TTT", "KYD"), ("KHH", "CMJ"), ("KHH", "WOT"), ("MZG", "CMJ"),
    ],
    # HK Express (UO) & Greater Bay (HB)
    "UO": [
        ("HKG", "TPE"), ("HKG", "RMQ"), ("HKG", "KHH"),
        ("HKG", "NRT"), ("HKG", "HND"), ("HKG", "KIX"), ("HKG", "FUK"), ("HKG", "OKA"), ("HKG", "NGO"), ("HKG", "TAK"), ("HKG", "SDJ"),
        ("HKG", "ICN"), ("HKG", "PUS"), ("HKG", "CJU"), ("HKG", "BKK"), ("HKG", "CNX"), ("HKG", "DAD"),
    ],
    "HB": [
        ("HKG", "TPE"), ("HKG", "NRT"), ("HKG", "KIX"), ("HKG", "ICN"), ("HKG", "BKK"), ("HKG", "SIN"), ("HKG", "MNL"),
    ],
    # Scoot (TR)
    "TR": [
        ("SIN", "TPE"), ("TPE", "NRT"), ("TPE", "CTS"), ("TPE", "ICN"),
        ("SIN", "KIX"), ("SIN", "ICN"), ("SIN", "BKK"), ("SIN", "SYD"), ("SIN", "MEL"), ("SIN", "PER"), ("SIN", "BER"), ("SIN", "ATH"),
    ],
    # Modern European / US routes (ITA AZ, JetBlue B6, Turkish IST, Beijing PKX, Berlin BER)
    "UA": [("TPE", "SFO"), ("NRT", "SFO"), ("NRT", "LAX"), ("NRT", "EWR"), ("HND", "SFO"), ("HND", "LAX"), ("HND", "EWR"), ("HND", "ORD"), ("HND", "IAD"), ("SIN", "SFO")],
    "DL": [("TPE", "SEA"), ("HND", "SEA"), ("HND", "LAX"), ("HND", "ATL"), ("HND", "DTW"), ("HND", "MSP"), ("HND", "HNL")],
    "B6": [
        ("JFK", "LHR"), ("JFK", "CDG"), ("JFK", "AMS"), ("JFK", "DUB"), ("BOS", "LHR"), ("BOS", "CDG"), ("BOS", "AMS"),
    ],
    "TK": [
        ("IST", "TPE"), ("IST", "NRT"), ("IST", "HND"), ("IST", "KIX"), ("IST", "ICN"), ("IST", "SIN"), ("IST", "BKK"), ("IST", "HKG"),
        ("IST", "LHR"), ("IST", "CDG"), ("IST", "FRA"), ("IST", "AMS"), ("IST", "BER"), ("IST", "JFK"), ("IST", "LAX"), ("IST", "SFO"), ("IST", "DXB"),
    ],
    "CA": [("PKX", "HND"), ("PKX", "ICN"), ("PKX", "SIN"), ("PKX", "LHR"), ("PKX", "SHA"), ("PKX", "CAN"), ("PKX", "SZX")],
    "MU": [("PKX", "HND"), ("PKX", "ICN"), ("PKX", "SHA"), ("PKX", "CAN"), ("PKX", "SZX"), ("PKX", "CTU")],
    "CZ": [("PKX", "HND"), ("PKX", "ICN"), ("PKX", "AMS"), ("PKX", "LHR"), ("PKX", "CAN"), ("PKX", "SZX"), ("PKX", "SHA")],
    "LH": [("BER", "FRA"), ("BER", "MUC")],
    "BA": [("BER", "LHR")],
    "AF": [("BER", "CDG")],
    "KL": [("BER", "AMS")],
    "U2": [("BER", "LGW"), ("BER", "ORY"), ("BER", "AMS"), ("BER", "BCN"), ("BER", "MXP"), ("BER", "ZRH")],
    "FR": [("BER", "STN"), ("BER", "DUB"), ("BER", "BCN"), ("BER", "FCO"), ("BER", "MAD")],
}

for al, pairs in MODERN_ROUTES.items():
    for a, b in pairs:
        raw_routes_operating[f"{a}-{b}"].add(al)
        raw_routes_operating[f"{b}-{a}"].add(al)

# Well-known genuine fifth-freedom routes (carrier not based in either endpoint country)
FIFTH_FREEDOM_WHITELIST = {
    ("TPE", "NRT"): {"CX", "TR"},
    ("TPE", "KIX"): {"CX"},
    ("TPE", "NGO"): {"CX"},
    ("TPE", "CTS"): {"TR"},
    ("TPE", "ICN"): {"TR", "CX"},
    ("NRT", "LAX"): {"SQ"},
    ("FRA", "JFK"): {"SQ"},
    ("MXP", "JFK"): {"EK"},
    ("ATH", "EWR"): {"EK"},
    ("SYD", "CHC"): {"EK"},
    ("BKK", "HKG"): {"EK"},
    ("SIN", "LHR"): {"QF"},
    ("SIN", "MEL"): {"EK"},
    ("BKK", "AMS"): {"BR", "CI"},
    ("BKK", "LHR"): {"BR"},
    ("BKK", "VIE"): {"BR"},
}
# Make fifth freedom symmetric
for (a, b), cset in list(FIFTH_FREEDOM_WHITELIST.items()):
    FIFTH_FREEDOM_WHITELIST[(b, a)] = set(cset)

# Clean final routes:
# 1. Both endpoints must exist in valid_airport_set
# 2. All airlines must exist in final_airlines
# 3. For DOMESTIC routes (same ISO country), strictly keep ONLY airlines from that country!
# 4. For INTERNATIONAL routes, when endpoint-country carriers exist, filter out third-country
#    unlabeled codeshares unless they are EU-single-market LCCs (FR/U2/W6/VY) or known fifth-freedom!
# 5. Sort airlines on each route: home-country airlines first, then curated, then route count.
EU_SINGLE_MARKET = {"GB", "IE", "FR", "DE", "NL", "BE", "LU", "ES", "PT", "IT", "AT", "CH", "PL", "CZ", "HU", "GR", "SE", "NO", "DK", "FI", "HR", "RO", "BG", "MT", "CY"}
EU_PAN_CARRIERS = {"FR", "U2", "W6", "VY", "EW", "DY"}

final_routes = {}
for pair, als in raw_routes_operating.items():
    src, dst = pair.split("-")
    if src not in valid_airport_set or dst not in valid_airport_set:
        continue
    src_iso = airport_iso_map.get(src, "")
    dst_iso = airport_iso_map.get(dst, "")
    is_domestic = bool(src_iso and src_iso == dst_iso)
    both_eu = (src_iso in EU_SINGLE_MARKET) and (dst_iso in EU_SINGLE_MARKET)
    ff_allowed = FIFTH_FREEDOM_WHITELIST.get((src, dst), set())

    valid_als = [al for al in als if al in final_airlines]
    if is_domestic:
        clean_als = [al for al in valid_als if final_airlines[al][4] == src_iso]
    else:
        home_als = [al for al in valid_als if final_airlines[al][4] in (src_iso, dst_iso)]
        if home_als:
            extra = [
                al for al in valid_als
                if al not in home_als and (al in ff_allowed or (both_eu and al in EU_PAN_CARRIERS))
            ]
            clean_als = home_als + extra
        else:
            clean_als = valid_als

    if not clean_als:
        continue

    def rank_al(code):
        info = final_airlines[code]
        al_iso = info[4]
        home_priority = 2 if (al_iso == src_iso or al_iso == dst_iso) else 1
        curated_bonus = 1 if code in AIRLINE_OVERRIDES else 0
        return (-home_priority, -curated_bonus, -info[6], code)

    clean_als.sort(key=rank_al)
    # Keep up to 12 carriers per O-D pair to stay crisp and compact
    final_routes[pair] = clean_als[:12]

# ---------------------------------------------------------------------------
# 6. Simplify Natural Earth 110m World Map GeoJSON for Offline Canvas Vector Map
# ---------------------------------------------------------------------------
with open(os.path.join(RAW_DIR, "world_110m.geojson"), encoding="utf-8") as f:
    world_gj = json.load(f)

world_polys = []
for feat in world_gj["features"]:
    geom = feat.get("geometry")
    if not geom:
        continue
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])

    def clean_ring(ring):
        pts = []
        last = None
        for pt in ring:
            x = round(pt[0], 1)
            y = round(pt[1], 1)
            if (x, y) != last:
                pts.append([x, y])
                last = (x, y)
        return pts if len(pts) >= 3 else None

    if gtype == "Polygon":
        outer = clean_ring(coords[0]) if coords else None
        if outer:
            world_polys.append(outer)
    elif gtype == "MultiPolygon":
        for poly in coords:
            if poly:
                outer = clean_ring(poly[0])
                if outer:
                    world_polys.append(outer)

# ---------------------------------------------------------------------------
# 7. Write JS Data Bundles (works both via HTTP server and directly via file://)
# ---------------------------------------------------------------------------
def write_js_bundle(filename, global_prop, payload):
    path = os.path.join(DATA_DIR, filename)
    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    content = (
        f"window.FOCUS_FLIGHT_DATA = window.FOCUS_FLIGHT_DATA || {{}};\n"
        f"window.FOCUS_FLIGHT_DATA.{global_prop} = {serialized};\n"
    )
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)
    print(f"Wrote {filename}: {len(content):,} bytes")

write_js_bundle("airports.js", "airports", final_airports)
airlines_list = sorted(final_airlines.values(), key=lambda x: (-x[6], x[0]))
write_js_bundle("airlines.js", "airlines", airlines_list)
write_js_bundle("routes.js", "routes", final_routes)
write_js_bundle("world-map.js", "worldLand", world_polys)

# Summary stats
print("\n=== BUILD SUMMARY ===")
print(f"Airports: {len(final_airports):,}")
print(f"Airlines: {len(airlines_list):,}")
print(f"Direct Routes: {len(final_routes):,}")
print(f"World Map Polygons: {len(world_polys):,}")
print("Sample routes:")
for p in ["TPE-NRT", "TSA-HND", "HND-CTS", "HND-ITM", "TSA-KNH", "TPE-LAX", "JFK-LHR", "SIN-LHR"]:
    print(f"  {p}: {final_routes.get(p)}")
