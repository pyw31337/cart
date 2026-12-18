/* 렛츠카트 — 표준 상품 분류 (assets/taxonomy.js)
   쿠팡·G마켓·11번가·네이버쇼핑·다나와·에누리가 공통으로 쓰는 '대분류 > 소분류' 구조에 맞춘다.
   (식품 / 음료 / 건강식품 / 출산·유아동 / 뷰티 / 패션·잡화 / 생활용품 / 주방용품 / 가구·인테리어 / 가전 /
    컴퓨터·디지털 / 스포츠·레저 / 자동차용품 / 문구·도서·취미 / 반려동물 / 여행·이용권)
   - 상품 하나하나를 이름으로 분류한다(classify). 규칙은 위에서부터 먼저 맞는 것이 이긴다.
   - 규칙에 안 걸리면 수집기가 붙인 품목군(groupSlug)의 기본 소분류로 내려간다.
   - 브라우저(window.Cart)와 Node(테스트) 둘 다에서 쓴다. */
(function (root) {
  "use strict";

  /* 대분류 → 소분류. [코드, 이름] */
  var CATS = [
    { code: "food", label: "식품", subs: [
      ["fruit", "과일"], ["veg", "채소·버섯"], ["meat", "정육·계란"], ["seafood", "수산·건어물"], ["rice", "쌀·잡곡"],
      ["noodle", "라면·면"], ["instant", "즉석밥·죽"], ["canned", "통조림·햄"], ["frozen", "냉동·간편식"], ["side", "김치·반찬"],
      ["snack", "과자·스낵"], ["sweets", "초콜릿·디저트"], ["bakery", "빵·시리얼"], ["nuts", "견과·건과"],
      ["sauce", "조미료·소스·오일"], ["seaweed", "김·해조류"], ["dairy", "우유·유제품"],
    ] },
    { code: "drink", label: "음료·커피", subs: [
      ["water", "생수·탄산수"], ["soda", "탄산·음료"], ["juice", "주스·과일음료"], ["plant", "두유·식물성음료"], ["coffee", "커피·차"],
    ] },
    { code: "health", label: "건강식품", subs: [["supp", "비타민·영양제"]] },
    { code: "baby", label: "출산·유아동", subs: [["formula", "분유·이유식"], ["care", "기저귀·유아용품"]] },
    { code: "beauty", label: "뷰티", subs: [["skin", "스킨케어"], ["makeup", "메이크업·향수"], ["hairbody", "헤어·바디"]] },
    { code: "fashion", label: "패션·잡화", subs: [["clothes", "의류"], ["shoes", "신발"], ["bags", "가방·잡화"], ["jewelry", "주얼리·시계"]] },
    { code: "living", label: "생활용품", subs: [
      ["paper", "화장지·물티슈"], ["laundry", "세제·섬유유연제"], ["dish", "주방세제"], ["cleaning", "청소·세정용품"],
      ["freshener", "탈취·방향·제습"], ["oral", "구강·면도"], ["bath", "욕실용품"], ["hygiene", "위생·의료용품"], ["goods", "생활잡화·공구"],
    ] },
    { code: "kitchen", label: "주방용품", subs: [["ware", "조리·식기·보관용기"]] },
    { code: "home", label: "가구·인테리어", subs: [["bedding", "침구·패드"], ["furniture", "가구"], ["interior", "인테리어·조명"], ["storage", "수납·정리"]] },
    { code: "appliance", label: "가전", subs: [
      ["fridge", "냉장고"], ["washer", "세탁기·건조기"], ["vacuum", "청소기"], ["air", "계절·공조가전"],
      ["kitchen", "주방가전"], ["tv", "TV·영상가전"], ["life", "생활·미용가전"],
    ] },
    { code: "digital", label: "컴퓨터·디지털", subs: [
      ["mobile", "모바일·웨어러블"], ["pc", "PC·저장장치·주변기기"], ["camera", "카메라·렌즈"], ["audio", "음향기기"], ["acc", "충전기·케이블·액세서리"],
    ] },
    { code: "sports", label: "스포츠·레저", subs: [["leisure", "스포츠·레저용품"], ["golf", "골프"], ["fitness", "헬스·운동기구"], ["camp", "캠핑·등산·낚시"], ["bike", "자전거·킥보드"]] },
    { code: "auto", label: "자동차용품", subs: [["car", "자동차용품"], ["tools", "공구"]] },
    { code: "office", label: "문구·도서·취미", subs: [["stationery", "문구·사무"], ["books", "도서·음반"], ["toys", "완구·취미·악기"]] },
    { code: "pet", label: "반려동물", subs: [["food", "사료·간식"], ["supplies", "반려동물용품"]] },
    { code: "travel", label: "여행·이용권", subs: [["ticket", "공연·체험·이용권"], ["lodging", "숙박·캠핑장"], ["service", "구독·서비스"]] },
  ];

  /* 규칙: [경로, 정규식]. 이름(+브랜드)에 대해 위에서부터 검사한다. 순서가 곧 우선순위. */
  var RULES = [
    ["travel.lodging", /글램핑|캠핑장|펜션|리조트|호텔|숙박|워터파크|온수수영장|풀빌라/],
    ["travel.ticket", /이용권|입장권|티켓|관람권|패키지여행|기프티콘|상품권/],
    ["travel.service", /구독|멤버십|보험|렌탈|월회비/],
    ["pet.food", /로얄캐닌|이즈칸|피니키|(^|\s)(독|캣)(\s|$)|강아지|고양이|캣츠랑|캐츠랑|뉴트리나|사료|츄르|반려.{0,3}간식|독 건강백서|캣타워 ?간식/],
    ["pet.supplies", /반려|애견|애묘|펫|캣타워|배변|모래|리드줄|하네스/],
    ["baby.formula", /분유|이유식|유아식|아기 ?과자|젖병/],
    ["baby.care", /기저귀|아기띠|유모차|카시트|아기|유아용|베이비|신생아|아동용 ?식기/],
    ["living.paper", /화장지|휴지|물티슈|키친타월|각티슈|두루마리|티슈|핸드타월|페이퍼타월/],
    ["beauty.skin", /마스크팩|시트마스크/],

    /* 가전·디지털 — 제품명이 분명한 것부터 */
    ["appliance.fridge", /냉장고|김치플러스|딤채|냉동고|와인셀러|김치냉장/],
    ["appliance.washer", /세탁기|건조기|워시타워|워시콤보|스타일러|의류관리기/],
    ["appliance.vacuum", /청소기|물걸레 ?(로봇|청소)|파워클린|스팀 ?청소|로봇청소/],
    ["appliance.tv", /\bTV\b|티비|프로젝터|사운드바|OLED|QLED|UHD/i],
    ["appliance.air", /공기청정|가습기|제습기|에어컨|선풍기|서큘레이터|히터|난방|온풍기|전기장판|전기요|온열|보일러|전기매트|난로|에어워셔|환풍/],
    ["appliance.kitchen", /에어프라이어|전자레인지|밥솥|전기포트|토스터|믹서|블렌더|커피 ?머신|캡슐 ?머신|정수기|식기세척기|인덕션|오븐|가스레인지|전기그릴|와플메이커|튀김기|제빙기|음식물 ?처리|전기압력|착즙기|핫플레이트|멀티쿠커|에스프레소 ?머신|가스 ?렌지|EP0820/i],
    ["appliance.life", /다리미|스티머|드라이어|고데기|면도기|전기면도|마사지기|안마|필립스|제모기|DST\d|손난로|이발기|매직기|에어랩/],
    ["digital.pc", /노트북|맥북|macbook|갤럭시북/i],
    ["digital.mobile", /아이폰|iphone|갤럭시|galaxy|스마트폰|아이패드|ipad|태블릿|스마트워치|apple watch|에어팟|airpods|맥북|macbook|노트북|워치\d|폴드|플립/i],
    ["digital.camera", /카메라|렌즈|캐논|니콘|삼각대|짐벌|액션캠|고프로|gopro|\bDJI\b|\bRF ?\d|\bEF ?\d|mm F\d/i],
    ["digital.audio", /이어폰|헤드폰|헤드셋|스피커|블루투스 ?(스피커|이어)|마이크(?!로|론)|\bZOOM\b|앰프|버즈|\bDAC\b/i],
    ["digital.acc", /충전기|케이블|보조배터리|거치대|C타입|어댑터|PPS|무선 ?충전|스마트폰 ?케이스|보호필름|메모큐/i],
    ["digital.pc", /모니터|\bSSD\b|\bHDD\b|메모리|\bRAM\b|그래픽카드|RTX|라이젠|인텔|\bCPU\b|메인보드|파워서플라이|마우스|키보드|로지텍|공유기|랜카드|데스크탑|\bUSB\b|\bSD\b|microSD|M\.2|NVMe|웹캠|\bPC\b|쿨러|프린터|복합기|\bNAS\b|외장|플래시 ?메모리|트랜센드|베스타|삼성전자 \d{3}/i],

    /* 자동차 */
    ["auto.tools", /드릴|임팩트|그라인더|전동 ?공구|전동가위|보쉬|아임삭|디월트|밀워키|\bBL18|18V|충전식 ?(톱|드릴)/i],
    ["auto.car", /카매트|차량용|블랙박스|타이어|엔진오일|와이퍼|오일필터|AGM|델코|세차|아이나비|팅크웨어|자동차|제네시스|그랜저|쏘나타|차박|트렁크/i],

    /* 뷰티 (건강식품보다 먼저: '콜라겐 크림' 같은 것) */
    ["beauty.makeup", /립스틱|립밤|파운데이션|쿠션|마스카라|섀도우|블러셔|아이라이너|메이크업|컨실러|파우더|네일|향수|퍼퓸|\bEDP\b|\bEDT\b|바비브라운 .*(립|파운)/i],
    ["beauty.hairbody", /샴푸|린스|컨디셔너|트리트먼트|헤어 ?(에센스|오일|팩)|바디워시|샤워젤|두피|염색|탈모|비누|핸드워시|데오도란트|바디 ?스크럽|입욕/],
    ["beauty.skin", /크림|로션|토너|에센스|앰플|세럼|스킨|클렌징|클렌저|선크림|선스틱|자외선|아이크림|미스트|보습|기초세트|스킨케어|화장품|뷰티세트|핸드크림|설화수|헤라|겔랑|닥터지|에스트라|세타필|라셀턴|바엘|일리윤|아토|풋 ?솔루션|오일 ?\d+ ?ml|기획세트|뷰티/],

    ["health.supp", /비타민|영양제|오메가|유산균|프로바이오|루테인|밀크씨슬|콜라겐|마그네슘|홍삼|프로틴|단백질 ?(쉐이크|파우더)|글리신|아연|칼슘|철분|쏘팔메토|코엔자임|건강기능|크릴|감마리놀렌|밀크씨슬|쏘로|엽산|스피루리나|보스웰리아|MSM|관절|정관장/i],

    /* 음료 */
    ["drink.plant", /두유|아몬드브리즈|귀리 ?음료|오트 ?음료|베지밀|식물성 ?음료/],
    ["drink.water", /생수|삼다수|아이시스|에비앙|탄산수|샘물|스파클|백산수|\b먹는 ?샘/],
    ["drink.coffee", /커피|아메리카노|라떼|맥심|카누|네스프레소|돌체구스토|녹차|홍차|티백|보리차|옥수수차|둥굴레차|MGC|스타벅스|스틱 ?믹스|\bTea\b|허브티|캐모마일|곡물차|히비스커스/i],
    ["drink.juice", /주스|쥬스|과즙|착즙|스무디|과일 ?음료|혼합 ?음료|넥타|식혜|수정과|매실 ?음료|비타민 ?음료/],
    ["drink.soda", /콜라|사이다|탄산|제로|환타|스프라이트|에이드|이온|포카리|게토레이|박카스|에너지|몬스터|레드불|토닉|칠성|음료수|파워에이드|밀키스|암바사|옥수수수염/],

    /* 식품 보정 — 다른 규칙에 먼저 걸리는 것들을 앞에서 가른다 */
    ["food.snack", /산도|이클립스|쌀과자|오리온 (비쵸비|포카칩|초코파이|다이제|초코송이|닥터유)/],
    ["food.bakery", /콘푸로스트|콘푸레이크|첵스|호떡믹스/],
    ["food.sweets", /호두파이|찹쌀떡|꿀방울떡|모찌/],
    ["food.sauce", /파스타 ?소스|쨈|과일잼|포도씨유|소갈비양념|액젓|디포리|육수/],
    ["food.noodle", /사발면|왕뚜껑|컵라면|스낵면|짜슐랭|우동사리/],
    ["food.frozen", /피자(?!치즈)|갈비탕|곰탕|도가니탕|해장국|미역국|국밥|순대국|감자탕|닭개장|김치찌개 ?\d|김치찜|교자|만두/],
    ["food.instant", /현미밥|발아현미밥|백미 ?\d+g|컵밥/],
    ["food.veg", /콩나물/],
    ["food.fruit", /대추방울/],
    ["food.canned", /참치(?!회|액|마요)|리챔|스팸/],

    /* 식품 — 가공품 → 신선 순. '냉동' 단독은 규칙이 아니라 기본 소분류에서 처리 */
    ["food.instant", /햇반|즉석밥|오뚜기밥|흰밥|컵반|죽 ?\d|즉석 ?(국|죽|카레|짜장)|누룽지|오뚜기밥|\b죽\b/],
    ["food.noodle", /라면|국수|파스타|우동|소면|짜장면|짬뽕|쌀국수|칼국수|냉면|컵누들|스파게티|메밀면|당면|쫄면|진라면|신라면|너구리|안성탕면|짜파게티|불닭/],
    ["food.canned", /통조림|참치캔|스팸|꽁치|골뱅이|번데기|런천|햄 ?(\d|선물|세트)|소시지|비엔나|동원참치|살코기 ?참치|마일드참치|캔 ?(\d|세트)/],
    ["food.side", /김치|반찬|젓갈|장아찌|나물|무침|절임|깍두기|장조림|명란|창난|어리굴|겉절이|젓|쌈무|피클|단무지|오이지|짱아찌|밑반찬/],
    ["food.seaweed", /조미김|파래김|곱창김|도시락김|식탁김|들기름김|재래김|김자반|김스낵|미역|다시마|\b톳\b|해초|김 ?\d+(g|매|봉)|(^|\s)김(\s|$)|맛김|캡김|돌김|전장김|김밥김|에코패키지/],
    ["food.meat", /소고기|돼지고기|닭고기|닭가슴살|닭다리|닭 ?\d|삼겹|목살|갈비|한우|한돈|계란|달걀|특란|왕란|메추리알|오리(?!지|온)|불고기|차돌|안심|등심|정육|양념육|족발|보쌈|곱창|대창|막창|앞다리|뒷다리|항정|수육|사태|우둔|LA ?갈비|찜갈비|훈제|베이컨|육포/i],
    ["food.seafood", /오징어|낙지|쭈꾸미|주꾸미|새우|굴비|생선|고등어|갈치|멸치|건어물|황태|북어|전복|꽃게|게장|조개|어란|문어|쥐포|한치|해산물|수산|광어|장어|뱅어|연어|대구|가자미|동태|명태|바지락|홍합|꼬막|낙지|어묵|오징어채|볶음멸치|진미채|골뱅이|참치회|회 ?\d|굴 ?\d|생굴|랍스터|대게|킹크랩|멍게|해삼/],
    ["food.fruit", /과일|사과|샤인머스캣|포도|딸기|귤|감귤|오렌지|바나나|키위|망고|토마토|수박|참외|복숭아|체리|블루베리|한라봉|레몬|아보카도|단감|곶감|자몽|멜론|파인애플|석류|천혜향|레드향|배 ?\d|(^|\s)배(\s|$)|무화과|자두|살구|산딸기|라임/],
    ["food.veg", /양파|감자|고구마|당근|(^|\s)무(\s|$)|배추|양배추|상추|시금치|대파|쪽파|마늘|버섯|애호박|오이|고추|브로콜리|콩나물|숙주|부추|깻잎|생강|알배기|청경채|샐러드|채소|야채|호박|가지|파프리카|옥수수|도라지|연근|우엉|쌈채|새송이|팽이|느타리|양송이|콩나물|비트|아스파라거스|무순|열무|얼갈이|미나리|냉이|두릅/],
    ["food.rice", /쌀|잡곡|현미|찹쌀|백미|흑미|귀리|보리쌀|혼합곡|찰보리|율무|렌틸|퀴노아|오트밀 ?\d|오곡/],
    ["food.nuts", /견과|아몬드|호두|땅콩|캐슈넛|피스타치오|건포도|건과|건조|건망고|곶감|해바라기씨|\b잣\b|밤 ?\d|대추|말린|마카다미아|호박씨|캐슈|브라질너트|하루견과|건대추|구기자|건블루베리/],
    ["food.sauce", /간장|고추장|된장|쌈장|소스|케첩|마요네즈|식초|소금|설탕|참기름|들기름|식용유|올리브유|포도씨유|카놀라유|양념|조미료|다시다|액젓|맛술|미림|카레|드레싱|올리고당|물엿|후추|향신료|굴소스|육수|스톡|부침가루|튀김가루|밀가루|전분|참치액|연두|시럽|꿀|잼|땅콩버터|파우더|가루|오일/],
    ["food.sweets", /초콜릿|초콜렛|초코|디저트|케이크|아이스크림|푸딩|마카롱|다이제|디저트|카라멜|캐러멜|젤라또|빙과|쿠키 ?샌드|에그타르트|티라미수|롤케이크|도넛|\b빵 ?샌드/],
    ["food.snack", /과자|스낵|칩|쿠키|비스킷|젤리|사탕|캔디|껌|초코파이|프링글스|새우깡|오레오|양갱|팝콘|크래커|웨하스|프레첼|칸초|오!감자|꼬깔콘|감자깡|양파링|홈런볼|꼬북칩|오징어땅콩|쌀과자|누룽지칩|에너지바|단백질바|시리얼바|롤리팝|마시멜로|강정|한과|약과|쫀드기|젤리빈/],
    ["food.bakery", /빵|시리얼|그래놀라|식빵|베이글|토스트|머핀|와플|모닝롤|바게트|크루아상|씨리얼|오트밀|호떡|핫케이크|팬케이크믹스|쿠키믹스|브레드/],
    ["food.dairy", /우유|요거트|요구르트|치즈|버터|생크림|연유|저지방|플레인 ?요|매일유업|서울우유|그릭|발효유|떠먹는|마시는|휘핑|우유|락토프리|카페라떼|아이스크림 ?우유|두번째/],
    ["food.frozen", /만두|피자|치킨너겟|돈까스|돈가스|튀김|볶음밥|밀키트|국물|탕 ?\d|찌개|떡볶이|핫도그|너겟|교자|비비고|유린기|순대|함박|동그랑땡|전 ?\d|냉동식품|냉동 ?(피자|만두|밥)|HMR|떡국|떡 ?\d|탕수육|닭강정|치킨 ?\d|스테이크 ?\d|라자냐|그라탕|도시락|샌드위치|김밥|주먹밥|컵밥|전골|부대찌개|곰탕|설렁탕|갈비탕|육개장|감자탕|꼬치/],

    /* 패션·잡화 */
    ["sports.golf", /골프|드라이버 ?(\d|\[|$|\s)|아이언|퍼터|웨지|혼마|테일러메이드|브리지스톤|캘러웨이|타이틀리스트|스카이캐디|골프백/],
    ["fashion.shoes", /신발|운동화|러닝화|스니커즈|구두|샌들|슬리퍼|부츠|트레킹화|로퍼|뉴발란스|에어맥스|조던|(^|\s)화(\s|$)|워킹화|등산화|레인부츠|힐 ?\d|플랫슈즈|아쿠아슈즈|신발 ?케이스|뮬|크록스/],
    ["fashion.jewelry", /반지(?!갑)|목걸이|귀걸이|팔찌|주얼리|14K|18K|24K|시계|다이아몬드(?!새우)|순금|골드바|\b실버/i],
    ["fashion.bags", /가방|백팩|숄더백|토트|크로스백|지갑|반지갑|벨트|모자|양말|장갑|머플러|스카프|안경|선글라스|우산|캐리어|파우치|버킷백|클러치|머니클립|넥타이|스톨|헤어핀|헤어밴드|목도리|마스크 ?줄|에코백|보스턴|빅백|\b(M|L)_[A-Z0-9]+/],
    ["sports.fitness", /러닝머신|사이클|요가|덤벨|바벨|아령|폼롤러|철봉|풀업|치닝|푸시업|멜킨|이고진|짐볼|운동기구|트램폴린|벤치프레스|스쿼트|스텝퍼|워킹패드|트레드밀|악력|밴드 ?세트|\b헬스\b|케틀벨|복근|스피닝|실내 ?자전거|스핀바이크|엑스바이크|원더바이크|티바이크|폴민바이크|좌식 ?(사이클|자전거)/],
    ["sports.camp", /캠핑|텐트|타프|랜턴|침낭|등산|아웃도어|낚시|버너|코펠|캠핑의자|배낭|트레킹 ?(폴|스틱)|아이스박스|쿨러백|캠핑박스|화로|릴 ?\d|낚싯대|스노우|스키|보드복/],
    ["sports.bike", /자전거|킥보드|스쿠터|헬멧|인라인|스케이트|보조바퀴|전동 ?(자전거|킥)|씽씽이/],
    ["fashion.clothes", /자켓|재킷|점퍼|패딩|코트|셔츠|티셔츠|(^|\s)티(\s|$)|팬츠|바지|청바지|니트|스웨터|원피스|스커트|후드|맨투맨|트레이닝|레깅스|속옷|파자마|잠옷|내의|플리스|가디건|조끼|풀오버|터틀넥|면바지|치노|반팔|긴팔|집업|언더웨어|브라|팬티|수영복|등산복|바람막이|다운|아우터|블라우스|슬랙스|드로즈|트렁크|래시가드|히트텍|기모|양털|폴로|맨투|조거|카고|데님|청자켓|스웨트|베스트|윈드브레이커|시밀레|사파리|무스탕|롱패딩|경량|고어텍스/],

    /* 주방·가구 */
    ["home.furniture", /가구|서랍장|식탁|의자|책상|소파|옷장|붙박이|장롱|테이블|수납장|책장|신발장|행거|거울|화장대|협탁|스툴|렌지대|리클라이너|침대 ?(프레임|\d)|프레임|책꽂이|파티션|벙커|매트리스/],
    ["home.bedding", /침구|이불|베개|토퍼|담요|쿨매트|방석|러그|카페트|쿠션|차렵|침대패드|매트리스커버|이불커버|패드 ?\[|극세사|누비|여름이불|솜|워셔블/],
    ["home.interior", /커튼|블라인드|조명|스탠드|벽지|시트지|액자|화분|인테리어|단열|뽁뽁이|창문|문풍지|발매트|스티커 ?벽|디퓨저 ?세트|우편함|도어락|게이트맨|벽시계|무드등|전구|LED ?등/],
    ["home.storage", /리빙박스|수납|정리함|바구니|옷걸이|압축팩|정리대|바스켓|서랍|보관함|멀티박스|이사박스/],
    ["kitchen.ware", /프라이팬|냄비|도마|식기|접시|그릇|텀블러|보냉|머그|(^|\s)컵(\s|$)|수저|젓가락|밀폐용기|보관용기|락앤락|도시락통|식탁매트|조리도구|쿠킹|종이호일|지퍼백|위생백|행주|물병|보틀|스텐|양념통|채반|쟁반|선반|슬라이딩|식기건조|건조대|칼 ?세트|주방칼|가위|국자|뒤집개|계량|믹싱볼|베이킹|보온|보냉백|라임키친|LIME KITCHEN|무타공|에코백 ?주방|쌀통|김치통|반찬통|유리 ?용기|와인잔|술잔|주전자|찜기|압력솥|웍|전골냄비|뚝배기|트레이|바스켓 ?주방|오븐장갑|앞치마/i],

    /* 생활용품 */
    ["living.dish", /주방세제|식기세척|설거지|트리오|프로쉬|퐁퐁|세정제 ?식기|수세미|그린레몬|식기 ?세제/],
    ["living.laundry", /세제|섬유유연제|세탁|표백|캡슐세제|얼룩|빨래|건조기시트|다우니|퍼실|피죤|드럼용|액체세제|가루세제|옥시크린|스프레이 ?세제/],
    ["living.freshener", /탈취|방향|디퓨저|제습|방충|모기|살충|습기|향초|캔들|섬유탈취|페브리즈|제습제|방향제|바퀴|개미|해충|쥐/],
    ["living.cleaning", /청소|걸레|락스|곰팡이|세정|밀대|청소포|배수구|변기|세척제|제거제|홈스타|스프레이|먼지|물때|찌든때|유리세정|욕실청소|클리너|오븐클리너|청소용품/],
    ["living.oral", /치약|칫솔|가글|구강|치실|전동칫솔|면도|구강세정|혀클리너|치간/],
    ["living.bath", /비데|샤워기|욕실|변기커버|수전|욕조|바스|샤워|욕실 ?매트|수건|타월|목욕|양변기|세면|칫솔꽂이|화장실/],
    ["living.hygiene", /마스크|소독|밴드|반창고|체온계|혈압|위생장갑|생리대|오버나이트|라이너|성인용|속지|위생봉투|쓰레기봉투|종량제|일회용|장갑|물파스|파스|핫팩|찜질|콘돔|임신|피임|안약|인공눈물|렌즈 ?세정|렌즈액/],

    /* 문구·취미 */
    ["office.stationery", /볼펜|(^|\s)펜(\s|$)|노트|스티커|라벨|파일|바인더|형광펜|매직|연필|지우개|문구|사무|스테이플러|메모|다이어리|포스트잇|복사용지|A4|폼텍|모나미|제트스트림|색연필|물감|풀 ?\d|테이프|가위 ?\d|클립|마커|캘린더|플래너|명함|인주|도장|수정테이프|샤프|필통/i],
    ["office.books", /도서|(^|\s)책(\s|$)|음반|\bCD\b|\bLP\b|소설|만화|교재|문제집|사전|전집|\bDVD\b|그림책|동화/i],
    ["office.toys", /장난감|레고|인형|피규어|퍼즐|보드게임|완구|블록|건담|프라모델|\bRC\b|악기|기타 ?\w|피아노|플루트|우쿨렐레|야마하|고퍼우드|영창|가베|놀이|마리오|타이토|아카데미과학|캐릭터|인형기계|\bDIY\b|보드 ?\[|카드게임|포켓몬|트레이딩 ?카드|코스프레|슬라임|조립|라이트세이버|스나이퍼|건 ?\d/i],
  ];

  /* 규칙에 안 걸린 상품의 기본 소분류 — 수집기가 붙인 품목군(groupSlug) 기준 */
  var BY_GROUP = {
    water: "drink.water", soda: "drink.soda", juice: "drink.juice", soy: "drink.plant", coffee: "drink.coffee",
    dairy: "food.dairy", baby: "baby.formula", noodle: "food.noodle", snack: "food.snack", bakery: "food.bakery",
    dessert: "food.sweets", canned: "food.canned", "instant-rice": "food.instant", kimchi: "food.side", seaweed: "food.seaweed",
    seafood: "food.seafood", meat: "food.meat", fruit: "food.fruit", nuts: "food.nuts", vegetable: "food.veg", rice: "food.rice",
    sauce: "food.sauce", "frozen-meal": "food.frozen", supplement: "health.supp", pet: "pet.supplies",
    "toilet-paper": "living.paper", "wet-wipes": "living.paper", detergent: "living.laundry", "dish-soap": "living.dish",
    cleaning: "living.cleaning", freshener: "living.freshener", mask: "living.hygiene", kitchenware: "kitchen.ware",
    bedding: "home.bedding", "home-goods": "living.goods", stationery: "office.stationery", books: "office.books", hobby: "office.toys",
    oral: "living.oral", shampoo: "beauty.hairbody", beauty: "beauty.skin", fashion: "fashion.clothes", jewelry: "fashion.jewelry",
    "kimchi-fridge": "appliance.fridge", fridge: "appliance.fridge", vacuum: "appliance.vacuum", laundry: "appliance.washer",
    "air-care": "appliance.air", "kitchen-appliance": "appliance.kitchen", tv: "appliance.tv", digital: "digital.pc",
    sports: "sports.leisure", auto: "auto.car", ticket: "travel.ticket", service: "travel.service", etc: "living.goods",
  };

  /* 수집기 품목군이 틀린 경우를 바로잡는, 대분류를 넘나드는 확실한 규칙(그룹 신뢰보다 우선) */
  var OVERRIDES = [
    ["auto.car", /엔진오일|휘발유|불스원샷|지크 ?X|\dW ?\d{2}/],
    ["fashion.clothes", /폴햄/],
    ["beauty.skin", /클렌저|클레이 팩/],
    
    ["appliance.life", /테팔|토마고|바비온|하성전자|조아스|계양전기/],
    ["drink.juice", /더 빅토리아/],
    ["drink.plant", /연세두유/],
    ["drink.coffee", /율무차|조지아 오리지널/],
    ["appliance.kitchen", /EP1220|돌체구스토 지니오|두유기/],
    ["living.hygiene", /순수한면/],
    ["living.laundry", /베이킹소다/],
    ["digital.pc", /크로스오버|알파스캔|마이크로닉스|이소닉 M[QR]/],
    ["office.stationery", /PILOT|젤펜|멀티펜|볼펜/],
    ["health.supp", /멜라토닌/],
    ["food.fruit", /주스용 (특대과|귤|사과)/],
    ["home.furniture", /에듀테이블/],
    ["living.paper", /깨끗한나라|화장지/],
    ["beauty.hairbody", /샤워 ?젤|배쓰 앤 샤워|헤어 ?컬러|왁스×/],
    ["beauty.skin", /포밍 ?워시|페이셜 ?워시|클렌징 ?티슈/],
    ["home.interior", /다운라이트/],
    ["fashion.bags", /스쿨백|책가방|웨이스트 팩/],
    ["food.seafood", /다이아몬드새우/],
    ["drink.plant", /아몬드 브리즈|아몬드브리즈/],
    ["sports.golf", /장타볼|다이아윙스/],
    ["food.dairy", /몽쉘.*생크림/],
    ["living.bath", /대림바스|노비타|이누스|코나에코|트레비 SS|쿠쿠전자 CBT|계림요업|아이젠 RDOL|핸드 ?타월(?!.*매)/],
    ["living.oral", /스케일러|스케일링/],
    ["living.cleaning", /욕실클리너|세탁조 클리너/],
    ["auto.car", /불스원 (클리어뷰|밸런스온)/],
    ["beauty.skin", /마스크팩/],
    ["baby.care", /하기스|기저귀/],
    ["fashion.bags", /양우산|숄더백|토트백|나일론 백팩|참장식 크로스/],
    ["food.noodle", /컵누들/],
    ["home.interior", /게이트맨|형광등|벌브|전구|T5 간접조명|크리스마스장식|트리전구/],
    ["fashion.shoes", /트레킹화/],
    ["appliance.life", /슈퍼소닉|에어스무스/],
    ["digital.pc", /GALAX|지포스/],
    ["digital.acc", /Apple Pencil|애플 ?펜슬/],
    ["pet.supplies", /배변패드/],
    ["fashion.clothes", /유솔|스파오/],
    ["appliance.fridge", /LG전자 B\d{3}W/],
    ["drink.coffee", /프렌치카페/],
    ["digital.camera", /SONY NP-F/],
    ["appliance.life", /이산화탄소 측정기/],
    ["sports.fitness", /엑스바이크|이고진 좌식/],
    ["fashion.bags", /카드홀더|카드지갑/],
    ["fashion.shoes", /아디다스 (삼바|갤럭시)|나이키 (런 디파이|보메로|이니시에이터)/],
    ["living.hygiene", /핫팩/],
    ["pet.supplies", /두부모래|고양이 ?모래|배변/],
    ["pet.food", /캣츠러브|천하제일 풍월|챠오/],
    ["living.laundry", /샤프란/],
    ["beauty.hairbody", /흑모비책/],
    ["beauty.makeup", /EDT|EDP/],
    ["digital.pc", /micro SD/i],
  ];

  var LABEL1 = {}, LABEL2 = {};
  CATS.forEach(function (c) {
    LABEL1[c.code] = c.label;
    c.subs.forEach(function (s) { LABEL2[c.code + "." + s[0]] = s[1]; });
  });

  /* 여러 종류가 섞여 들어오는 품목군 — 이름 규칙이 대분류까지 결정한다.
     나머지 품목군은 수집기 분류를 믿고, 규칙은 그 대분류 안에서 소분류만 가른다(예: '김치톡톡' 김치냉장고가 반찬이 되지 않게). */
  var MIXED = {
    digital: ["digital", "appliance"],
    fashion: ["fashion", "beauty"],
    beauty: ["beauty", "appliance", "health"],
    hobby: ["office", "pet"],
    "home-goods": ["living", "home", "kitchen", "digital"],
    etc: ["living", "home", "kitchen", "auto", "office", "travel"],
    sports: ["sports", "fashion"],
    bedding: ["home", "sports", "appliance"],
    auto: ["auto", "digital"],
    pet: ["pet"],
  };

  function classify(item) {
    var name = String(item && item.name || "");
    var hay = name + " " + String(item && item.brand || "");
    var slug = item && item.groupSlug;
    var fb = BY_GROUP[slug];
    var i;
    for (i = 0; i < OVERRIDES.length; i++) if (OVERRIDES[i][1].test(hay)) return OVERRIDES[i][0];
    if (fb && !MIXED[slug]) {
      var l1 = fb.split(".")[0];
      for (i = 0; i < RULES.length; i++) {
        if (RULES[i][0].split(".")[0] === l1 && RULES[i][1].test(hay)) return RULES[i][0];
      }
      return fb;
    }
    var allow = MIXED[slug];
    for (i = 0; i < RULES.length; i++) {
      if ((!allow || allow.indexOf(RULES[i][0].split(".")[0]) >= 0) && RULES[i][1].test(hay)) return RULES[i][0];
    }
    return fb || "living.goods";
  }
  function split(path) {
    var p = String(path).split(".");
    return { l1: p[0], l2: p[1], path: path };
  }

  var api = {
    CATS: CATS, RULES: RULES, BY_GROUP: BY_GROUP,
    classify: classify, split: split,
    label1: function (code) { return LABEL1[code] || "기타"; },
    label2: function (path) { return LABEL2[path] || "기타"; },
    /* 품목군 하나의 대표 대분류(홈 '잘 팔리는 품목' 타일용) */
    l1OfGroup: function (slug) { return (BY_GROUP[slug] || "living.goods").split(".")[0]; },
  };

  var C = root.Cart;
  if (C) {
    C.TAXO = api;
    C.L1 = CATS.map(function (c) { return { code: c.code, label: c.label }; });
    C.l1Label = api.label1;
  }
  root.CartTaxo = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
