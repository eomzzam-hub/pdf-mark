/* app.js — 현장용 PDF 마킹 PWA v6.3 (100% client-side)
 * PDF.js 로 도면을 보고, 캔버스에 주석을 얹고, pdf-lib / DXF 로 저장.
 *
 * v6.3:
 *  - 고속 공간인덱스 벡터 렌더러(vector.js): 페이지 operatorList 를 한 번만 해석해
 *    97,012 패스/3,646 글자를 64pt 그리드로 인덱싱, 보이는 셀만 매 프레임 메인 캔버스에
 *    네이티브 DPR 로 직접 그린다 → 이동·확대 중에도 흐림/뭉개짐 없음, 프레임 10ms 안팎.
 *    지원 못 하는 연산(이미지·그라디언트·Type3 등)이 나오면 기존 PDF.js 경로로 자동 폴백.
 *  - 글자 선택창 유령 클릭 수정: 캔버스 탭(pointerup) 직후 브라우저가 같은 좌표로 보내는
 *    호환 click 이 새로 뜬 모달의 버튼을 누르던 문제 → 모달 열기를 지연(40ms) + 열린 시각 가드.
 *  - 선 굵기: 연결관·배수관·NEW-폴리·펜 0.06pt, 추정관거(파란선) 0.1pt (화면·PDF 동일, DXF 그대로)
 *  - 정점 편집 꾹 누르기: 650ms, 손가락 흔들림 허용 20 CSS px, 빗나간 꾹누르기가 팬으로 새지 않게,
 *    빈 곳 탭으로 정점 편집 종료, 포인터 누락 안전 정리.
 *
 * v6.2 (실제 Android 폰 DPR3 흐림 버그 긴급 수정):
 *  - 선명 프레임 DPR 상한 2.0 (메인 캔버스는 DPR3 그대로 → 주석·심볼·얇은 선은 1:1 선명)
 *    + 오버스캔 1.6× → 1.1× : 폰에서 프레임 픽셀 6.0M → 1.6M (약 4× 빠름)
 *  - 진행 중인 PDF 렌더는 카메라가 그 프레임의 오버스캔 여유를 넘어 실제로 바뀐 경우에만 취소.
 *    탭·심볼·넘버링·그리기·도구 전환은 렌더를 취소하지 않는다.
 *  - 렌더 오류는 console.error 로 남기고 자동 재시도(최대 2회).
 *  - 선 굵기: 연결관·배수관·NEW-폴리·펜 0.03pt, 추정관거(파란선) 0.06pt (화면·PDF 동일, DXF 그대로)
 *  - 터치 히트 반경 26 CSS px 고정 (얇은 선도 정점 편집·지우개로 쉽게 잡힘)
 *
 * v6.1:
 *  - 화면 갈라짐(선명 사각형 vs 흐린 바탕) 제거: 손을 멈추면 뷰포트 1.6배 오버스캔
 *    선명 프레임 1장을 통째로 렌더해 완성됐을 때만 교체(atomic swap).
 *    화면에는 항상 한 소스(프레임 또는 베이스)만 그려 경계선이 없다.
 *  - 선 굵기 0.01pt 고정 (화면·PDF 동일; DXF 0.01 / NEW 0)
 *
 * v6:
 *  - 색·굵기 버튼 제거, 레이어 고유색·굵기 고정 (심볼 black / ACI 7)
 *  - 연결관·배수관 → 파란 추정관거 교차점 자동 트림 (캔버스·PDF·DXF)
 *  - 연결관·배수관·펜 탭 1초 꾹 누르기로 정점 편집, 지우개는 순수 삭제만
 *  - 4096px 바탕 + 3단계 밉맵 캐시 + 디테일 버퍼 페더(경계선 제거)
 *  - 글자 팝업 자동 키보드 차단 (직접 입력 탭 시에만 키보드)
 *  - NEW-폴리 닫기(폐합) → 닫힌 폴리곤 (DXF 70=1)
 *  - 모든 글자 중앙 중심(MIDDLE_CENTER)
 *  - 폴리라인: 1클릭 → 2클릭 누르고 끌면 가상선 + 손 떼면 그려짐, 2손가락은 항상 팬/줌
 *  - 넘버링 빈 번호 자동 채우기 + 활성 탭 재탭 시 수동 변경
 *  - 최근 연 PDF + 마킹 자동 복원 (IndexedDB)
 */
(function () {
  'use strict';

  var Symbols = window.PDFMarkSymbols;
  var pdfjsLib = window.pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

  var FONT = '"Noto Sans KR","Noto Sans CJK KR","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif';

  // ── 고정 사양 (v6) — 레이어 고유색·굵기, 사용자가 바꿀 수 없음 ──────────
  var SYMBOL_SIZE = 1.0;                  // 실척 (v6.4: 원본 CAD 블록 1:1 = 큰 원 Ø0.885pt·정화조/작은 원 0.664pt, 후영리-Model.pdf 실측 0.5533pt/unit)
  var SYMBOL_COLOR = '#000000';           // 심볼 고정 검정 (DXF ACI 7)
  var LINE_WIDTH = 0.06;                  // 기본 선 굵기 (pt): 연결관·배수관·NEW-폴리·펜 — 화면·PDF 동일 (DXF 0.01 / NEW 0)
  var EST_WIDTH = 0.1;                    // 추정관거(파란선) 굵기 (pt): 기본의 약 1.67배
  var NUMBER_STYLE = { size: 0.8, color: '#4f1b87', layer: '_HT_배수설비No', aci: 197, trueColor: 0x4f1b87 };   // v9: 넘버링 0.8pt (글자와 동일)
  var TEXT_STYLE   = { size: 0.8, color: '#7F7FFF', layer: '_HT_NEW-TEXT', aci: 171, trueColor: 0x7F7FFF };
  var LINE_STYLES = {
    'link':     { layer: '_HT_연결관',   aci: 10,  color: '#FF0000', ptWidth: LINE_WIDTH, dxfWidth: 0.01, snap: true,  mesh: 'polyline' },
    'drain':    { layer: '_HT_배수관',   aci: 30,  color: '#FF7F00', ptWidth: LINE_WIDTH, dxfWidth: 0.01, snap: true,  mesh: 'polyline' },
    'est-poly': { layer: '_HT_추정관거', aci: 5,   color: '#0000FF', ptWidth: EST_WIDTH,  dxfWidth: 0.01, snap: false, mesh: 'polyline' },
    'est-pen':  { layer: '_HT_추정관거', aci: 5,   color: '#0000FF', ptWidth: EST_WIDTH,  dxfWidth: 0.01, snap: false, mesh: 'pen' },
    'new-poly': { layer: '_HT_NEW-HOUSE', aci: 140, color: '#00BFFF', ptWidth: LINE_WIDTH, dxfWidth: 0, snap: false, mesh: 'polyline' },
    'new-pen':  { layer: '_HT_NEW-HOUSE', aci: 140, color: '#00BFFF', ptWidth: LINE_WIDTH, dxfWidth: 0, snap: false, mesh: 'pen' }
  };
  var PRESET_ROW1 = ['공가', '폐가', '창고', '부속', 'VH', '컨테이너'];
  var PRESET_ROW2 = ['추정관로', '자연방류', '자연배수', '자연수로'];
  var SNAP_TAP_PX = 30;                   // 연결관/배수관 심볼 스냅 탭 반경 (화면 px, 넉넉하게)
  var HIT_RADIUS_PX = 26;                 // 손가락 히트 반경 (CSS px) — 선이 얇아도 정점 편집·지우개로 쉽게 잡히게 화면 기준 고정

  // 성능 상수 (v6.2 — 실제 Android 폰 DPR3 대응)
  var OVERSCAN = 1.1;                     // 뷰포트 1.1배(양옆 5% 여유)만: 모바일에서 빠르게 선명해지도록
  var SHARP_DPR_CAP = 2.0;                // 선명 프레임 렌더 DPR 상한 (390×844 폰: 1.1× 기준 약 1.6M px)
  var DETAIL_MAX_PIXELS = 6000000;        // 선명 프레임 1장 픽셀 상한 (RAM 안전)
  var BASE_MAX_SIDE = 4096;               // 전체 페이지 바탕 최대 변 (px)
  var BASE_MAX_PIXELS = 16000000;         // 바탕 캔버스 픽셀 상한 (모바일 RAM 안전)
  var MIP_LEVELS = 3;                     // 3단계 밉맵 (L0 → 1/2 → 1/4)
  var SHARPEN_DELAY = 60;                 // 선명 프레임 렌더 debounce (ms)
  var FRAME_ACCEPT_MARGIN = 0;            // 선명 프레임이 뷰포트를 100% 덮으면 다시 안 그린다
  var LONG_PRESS_MS = 650;                // 정점 편집 진입 꾹 누르기 (ms) — 반응 좋게 650ms
  var LONG_PRESS_MOVE_TOL = 20;           // 꾹 누르는 동안 허용하는 손가락 흔들림 (CSS px)
  var DRAG_HOLD_MS = 200;                 // v10: 심볼·글자·넘버링 이동 꾹 누르기 0.2초 (ms) — 그 전엔 드래그가 화면 팬
  var DRAG_HOLD_TOL = 10;                 // v9: 꾹 누르기 전 허용하는 손가락 흔들림 (CSS px)
  var ROW_DELETE_HOLD_MS = 1000;          // v9: 사용자 추가 행 삭제 꾹 누르기 (ms)
  try {
    if (navigator.deviceMemory && navigator.deviceMemory <= 3) BASE_MAX_PIXELS = 6000000;
  } catch (e) {}

  // ── DOM ────────────────────────────────────────────────────────────────
  var $ = function (s) { return document.querySelector(s); };
  var stage = $('#stage');
  var canvas = $('#canvas');
  var ctx2d = canvas.getContext('2d');
  var fileInput = $('#fileInput');
  var pageSelect = $('#pageSelect');
  var undoBtn = $('#undoBtn');
  var redoBtn = $('#redoBtn');
  var saveBtn = $('#saveBtn');
  var emptyState = $('#emptyState');
  var symbolTray = $('#symbolTray');
  var trayItems = $('#trayItems');
  // v22 DOM (7칸 트레이 받이 팝업 · 글자 배지 · 빈 열 삭제 확인 · 뒤로가기 확인)
  var trayPopup = $('#trayPopup');
  var trayPopupItems = $('#trayPopupItems');
  var trayPopupArrow = $('#trayPopupArrow');
  var textBadge = $('#textBadge');
  var wlDelColModal = $('#wlDelColModal');
  var wlDelColName = $('#wlDelColName');
  var wlDelColCancel = $('#wlDelColCancel');
  var wlDelColOk = $('#wlDelColOk');
  var backConfirmModal = $('#backConfirmModal');
  var backConfirmMsg = $('#backConfirmMsg');
  var backExitBtn = $('#backConfirmExit');
  var backCancelBtn = $('#backConfirmCancel');
  var backWorklogBtn = $('#backConfirmWorklog');
  var toolbar = $('#toolbar');
  var polyBar = $('#polyBar');
  var polyUndoBtn = $('#polyUndoBtn');
  var polyCancelBtn = $('#polyCancelBtn');
  var polyDoneBtn = $('#polyDoneBtn');
  var polyCloseBtn = $('#polyCloseBtn');
  var vertexBar = $('#vertexBar');
  var vertexDoneBtn = $('#vertexDoneBtn');
  var vertexDeleteBtn = $('#vertexDeleteBtn');
  var numberHelp = $('#numberHelp');
  var penMenu = $('#penMenu');
  var penOpts = Array.prototype.slice.call(penMenu.querySelectorAll('.pen-opt'));
  var rotateHint = $('#rotateHint');
  var toastEl = $('#toast');
  var busyEl = $('#busy');
  var busyText = $('#busyText');
  var textModal = $('#textModal');
  var textInput = $('#textInput');
  var textBg = $('#textBg');
  var textSurveyDone = $('#textSurveyDone');   // v27: 조사완료 빨간 원 오버레이
  var textSurveyHint = $('#textSurveyHint');
  var textOk = $('#textOk');
  var textCancel = $('#textCancel');
  var textPresetRow1 = $('#textPresetRow1');
  var textPresetRow2 = $('#textPresetRow2');
  var numberModal = $('#numberModal');
  var numberTitle = $('#numberTitle');
  var numberInput = $('#numberInput');
  var numberOk = $('#numberOk');
  var numberCancel = $('#numberCancel');
  var numberBadge = $('#numberBadge');
  var saveModal = $('#saveModal');
  var savePdfBtn = $('#savePdfBtn');
  var saveAllBtn = $('#saveAllBtn');
  var saveCancel = $('#saveCancel');
  // v25 DOM (드라이브 백업 확인 · 백업 파일 복원 확인)
  var driveBackupModal = $('#driveBackupModal');
  var driveBackupMsg = $('#driveBackupMsg');
  var driveBackupNo = $('#driveBackupNo');
  var driveBackupYes = $('#driveBackupYes');
  var restoreConfirmModal = $('#restoreConfirmModal');
  var restoreConfirmMsg = $('#restoreConfirmMsg');
  var restoreWarnMsg = $('#restoreWarnMsg');
  var restoreCancel = $('#restoreCancel');
  var restoreOk = $('#restoreOk');
  var infoModal = $('#infoModal');
  var infoTitle = $('#infoTitle');
  var infoBody = $('#infoBody');
  var infoOk = $('#infoOk');
  var infoCancel = $('#infoCancel');
  // v7 DOM
  var worklogBtn = $('#worklogBtn');
  var worklogBtnLabel = $('#worklogBtnLabel');
  // v14 DOM (상단 자동/수동 자동입력 토글)
  var autoFillBtn = $('#autoFillBtn');
  var autoFillBtnLabel = $('#autoFillBtnLabel');
  // v9 DOM (사진)
  var photoBtn = $('#photoBtn');
  var photoModal = $('#photoModal');
  var photoHouseInput = $('#photoHouseInput');
  var photoPrevBtn = $('#photoPrevBtn');
  var photoNextBtn = $('#photoNextBtn');
  var photoABtn = $('#photoABtn');
  var photoBBtn = $('#photoBBtn');
  var photoACount = $('#photoACount');
  var photoBCount = $('#photoBCount');
  var photoClose = $('#photoClose');
  var photoReset = $('#photoReset');
  var photoResetModal = $('#photoResetModal');
  var photoResetMsg = $('#photoResetMsg');
  var photoResetCancel = $('#photoResetCancel');
  var photoResetOk = $('#photoResetOk');
  var photoVideo = $('#photoVideo');
  var photoCamMsg = $('#photoCamMsg');
  // v21 DOM (번호 검색 · 사진 부족 확인 · 2초 썸네일)
  var findBtn = $('#findBtn');
  var searchModal = $('#searchModal');
  var searchInput = $('#searchInput');
  var searchChips = $('#searchChips');
  var searchHint = $('#searchHint');
  var searchCancel = $('#searchCancel');
  var searchGo = $('#searchGo');
  var photoWarnModal = $('#photoWarnModal');
  var photoWarnMsg = $('#photoWarnMsg');
  var photoWarnCancel = $('#photoWarnCancel');
  var photoWarnShoot = $('#photoWarnShoot');
  var photoWarnGo = $('#photoWarnGo');
  var photoThumb = $('#photoThumb');
  var photoThumbImg = $('#photoThumbImg');
  var photoThumbLabel = $('#photoThumbLabel');
  // v11 DOM (사진: 4:3 뷰파인더 · 줌 배지 · 렌즈 토글)
  var photoCam = $('#photoCam');
  var photoFlash = $('#photoFlash');   // v18: 셔터 흰색 플래시
  var photoZoomBadge = $('#photoZoomBadge');
  var photoLensToggle = $('#photoLensToggle');
  var photoLens05 = $('#photoLens05');
  var photoLens1 = $('#photoLens1');
  var photoLens2 = $('#photoLens2');
  var photoLens3 = $('#photoLens3');
  var numPrefixEnabled = $('#numPrefixEnabled');
  var numPrefixInput = $('#numPrefixInput');
  var numUnitHundred = $('#numUnitHundred');
  var numUnitThousand = $('#numUnitThousand');
  var numPreview = $('#numPreview');
  var dupSymbolModal = $('#dupSymbolModal');
  var dupSymbolIcon = $('#dupSymbolIcon');
  var dupOk = $('#dupOk');
  var dupCancel = $('#dupCancel');
  var worklogView = $('#worklogView');
  var wlScroll = $('#wlScroll');
  var wlTable = $('#wlTable');
  var wlAddColBtn = $('#wlAddColBtn');
  var wlAddRowBtn = $('#wlAddRowBtn');
  var wlSettingsBtn = $('#wlSettingsBtn');
  var wlCopyBar = $('#wlCopyBar');
  var wlCopyText = $('#wlCopyText');
  var wlCopyCancel = $('#wlCopyCancel');
  var wlRowModal = $('#wlRowModal');
  var wlRowNameInput = $('#wlRowNameInput');
  var wlRowCancel = $('#wlRowCancel');
  var wlRowOk = $('#wlRowOk');
  var wlDelRowModal = $('#wlDelRowModal');
  var wlDelRowName = $('#wlDelRowName');
  var wlDelRowCancel = $('#wlDelRowCancel');
  var wlDelRowOk = $('#wlDelRowOk');
  var wlModal = $('#wlModal');
  var wlModalTitle = $('#wlModalTitle');
  var wlModalBody = $('#wlModalBody');
  var wlModalClear = $('#wlModalClear');
  var wlModalCancel = $('#wlModalCancel');
  var wlModalOk = $('#wlModalOk');
  var wlSettingsModal = $('#wlSettingsModal');
  var wlSetInspector = $('#wlSetInspector');
  var wlSetSurveyDate = $('#wlSetSurveyDate');
  var wlSetArea = $('#wlSetArea');
  var wlSetDistrict = $('#wlSetDistrict');
  var wlSetWorker = $('#wlSetWorker');         // v26: 작업자 (파일명 · 드라이브 폴더용, 조사자 HT와 별도)
  var wlSetAddrRadius = $('#wlSetAddrRadius');   // v23: 주소 검색 반경(mm)
  var wlSetDriveUrl = $('#wlSetDriveUrl');       // v25: 드라이브 백업 주소
  var wlRestoreBtn = $('#wlRestoreBtn');         // v25: 백업 파일 복원 (.json)
  var wlRestoreInput = $('#wlRestoreInput');
  var wlHelpBtn = $('#wlHelpBtn');               // v27: 사용방법
  var wlHelpModal = $('#wlHelpModal');
  var wlHelpBody = $('#wlHelpBody');
  var wlHelpClose = $('#wlHelpClose');
  var wlSetCancel = $('#wlSetCancel');
  var wlSetOk = $('#wlSetOk');
  var pinLock = $('#pinLock');
  var pinInput = $('#pinInput');
  var pinError = $('#pinError');
  var pinOk = $('#pinOk');

  // ── 상태 ───────────────────────────────────────────────────────────────
  var DPR_CAP = 3;
  function dpr() { return Math.min(window.devicePixelRatio || 1, DPR_CAP); }

  var pdfBytes = null;
  var pdfJsDoc = null;
  var pdfName = '';
  var pdfSize = 0;
  var numPages = 0;
  var pageNum = 1;
  var pageProxy = null;
  var pageW = 0, pageH = 0;

  var view = { scale: 1, tx: 0, ty: 0, rot: 0 };
  var fitted = false;

  // 성능 레이어
  var baseCache = {};        // pageNum -> {canvas, scale, levels, pageW, pageH}
  var baseLayer = null;
  var mipCache = {};         // pageNum -> {levels:[{canvas,scale}], pageW, pageH}
  var lastMipLevel = -1;     // 마지막 draw 에서 쓴 밉 단계
  var lastDrawSource = 'none'; // 마지막 draw 의 도면 소스: 'frame' | 'base' | 'white' | 'none'
  var baseTask = null;
  var baseTaskToken = 0;
  var sharpFrame = null;     // 지금 화면의 선명 프레임 1장 {canvas, view, padX, padY, wCss, hCss, dpr, page, pageW, pageH, ready, ms}
  var detailTask = null;
  var detailCam = null;      // 진행 중인 선명 프레임 렌더의 카메라 {scale, tx, ty, W, H, padX, padY}
  var detailToken = 0;
  var sharpenTimer = null;
  var detailRetries = 0;     // 렌더 오류 시 자동 재시도 횟수
  var usageClock = 0;
  var perf = { detailRenders: 0, detailMs: [], baseMs: 0, cancelled: 0 };

  // 고속 벡터 렌더러 (v6.3)
  var vecPage = null;        // {page, pageW, pageH, ...} — PDFMarkVector.build 결과
  var vecToken = 0;
  var vecInfo = { status: 'none', buildMs: 0, wallMs: 0, items: 0, texts: 0, lastMs: 0, lastItems: 0, lastTexts: 0, draws: 0, page: 0, recent: [] };

  var annotations = [];
  var history = [];
  var redoStack = [];
  var uidCounter = 0;
  var tool = 'numbering';
  var currentSymbol = 0;
  var penMode = 'est-poly';
  var numbering = { base: null, lastPlaced: null };
  var numberResetMode = false;
  var lastStampedSymbolId = null;   // v7 A안: 같은 심볼 연속 입력 감지 (다른 심볼 선택·다른 도구 사용 시에만 초기화)
  var pendingDup = null;            // v7: 확인창 대기 중인 심볼 스탬프 좌표
  var worklogOpen = false;          // v7: 작업일보 전체 화면 표시 여부

  var draftPoly = null;      // {page, kind, pts:[[x,y]], hover:{x,y}|null, startSym:uid|null, endSym:uid|null}
  var activeDraw = null;     // 자유 펜 그리는 중
  var rotating = null;       // {uid}
  var pendingText = null;
  var pendingTextChoice = null;   // v22: 글자 버튼에서 먼저 고른 대기 글자 { text, bg } — 도면 탭하면 바로 배치
  // v27: 조사완료 빨간 원 — 화면 오버레이 전용. localStorage pdfmark:doneHighlight:v1 = { enabled, labels }
  var DONE_HIGHLIGHT_KEY = 'pdfmark:doneHighlight:v1';
  var DONE_TEXT_RING_RATIO = 0.6;
  var DONE_RING_COLOR = '#dc2626';
  var DONE_RING_FILL = 'rgba(239, 68, 68, 0.10)';
  var ALL_TEXT_PRESETS = PRESET_ROW1.concat(PRESET_ROW2);
  var doneHighlight = { enabled: false, labels: [] };
  var doneHighlightDraft = [];
  var surveyRingDraws = 0;   // 테스트용: 실제로 원을 그린 횟수
  var busyCount = 0;
  var vertexEdit = null;     // {uid, dragIdx} — 정점 편집 모드
  var longPress = null;      // {timer, pointerId, pos, page} — 1초 꾹 누르기 감지
  var lastPdfRestoring = false;
  // ── v29: DXF 모드 상태 (.dxf 선택 시 자동 전환) ───────────────────────────
  var docMode = 'pdf';            // 'pdf' | 'dxf'
  var dxfBytes = null;
  var lastDxfDraw = null;
  var CAD_PER_PT = 0.5533;        // 후영리 PDF 실측 1 CAD unit = 0.5533 pt (PDF 모드 심볼 1.0pt = 실척 CAD 블록)
  var DXF_SYMBOL_SIZE = 1 / CAD_PER_PT;   // DXF 페이지(DXF 1단위=1단위)에서 심볼 상자 = 1.807 → 블록 r=0.8 그대로
  var DXF_TEXT_SIZE = 1.0;        // v29 글자 크기 1.0 (넘버링·메모)
  function isDxfMode() { return docMode === 'dxf' && !!(window.PDFMarkDXF && window.PDFMarkDXF._state && window.PDFMarkDXF._state.model); }
  function hasDoc() { return !!pdfJsDoc || isDxfMode(); }
  function curSymbolSize() { return docMode === 'dxf' ? DXF_SYMBOL_SIZE : SYMBOL_SIZE; }
  function curNumberSize() { return docMode === 'dxf' ? DXF_TEXT_SIZE : NUMBER_STYLE.size; }
  function curTextSize() { return docMode === 'dxf' ? DXF_TEXT_SIZE : TEXT_STYLE.size; }

  // 포인터/제스처
  var pointers = new Map();
  var gesture = null;
  var single = null;
  var suppressSingle = false;

  // ── 유틸 ───────────────────────────────────────────────────────────────
  // v10: 다크 테마·토글 완전 삭제 — 항상 고대비 라이트 모드 하나만 사용한다.
  // (예전 기기의 localStorage pdfMarkupTheme_v1 값은 읽지 않으므로 영향 없음)
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function clonePts(pts) { return pts.map(function (p) { return [p[0], p[1]]; }); }
  function uid() { return 'u' + (++uidCounter) + '_' + Math.floor(Math.random() * 1e6).toString(36); }
  function lwSize() { return LINE_WIDTH; }
  function lineStyle(kind) { return LINE_STYLES[kind] || null; }
  function linePtWidth(kind) {
    if (docMode === 'dxf') return 0.05;   // v29 DXF 모드: 화면 선 굵기 = DXF const_width(0.05) 기준
    var st = LINE_STYLES[kind]; return st ? st.ptWidth : LINE_WIDTH;
  }
  function kindColor(kind) { var st = lineStyle(kind); return st ? st.color : '#0000FF'; }
  function symById(id) { return Symbols.get(id); }
  function findAnnByUid(u) { for (var i = 0; i < annotations.length; i++) if (annotations[i].uid === u) return annotations[i]; return null; }
  function findSymbolByUid(u) { var a = u ? findAnnByUid(u) : null; return (a && a.type === 'symbol') ? a : null; }

  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 1700);
  }
  function setBusy(on, text) {
    busyCount += on ? 1 : -1;
    if (busyCount < 0) busyCount = 0;
    if (busyCount > 0) { if (text) busyText.textContent = text; busyEl.hidden = false; }
    else busyEl.hidden = true;
  }
  function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }

  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ── 화면 크기 & 뷰 변환 ────────────────────────────────────────────────
  function cssSize() { return { w: canvas.clientWidth || stage.clientWidth, h: canvas.clientHeight || stage.clientHeight }; }
  function fitScale() {
    var s = cssSize();
    if (!pageW || !pageH) return 1;
    return Math.min(s.w / pageW, s.h / pageH);
  }
  function minScale() { return fitScale() * 0.9; }
  function maxScale() { return Math.max(fitScale() * 36, 120); }

  function fitView() {
    var s = cssSize();
    if (!pageW || !pageH || !s.w || !s.h) return;
    var rot = view.rot || 0;
    var c = Math.abs(Math.cos(rot)), sn = Math.abs(Math.sin(rot));
    var bw = pageW * c + pageH * sn, bh = pageW * sn + pageH * c;
    var sc = Math.min(s.w / bw, s.h / bh) * 0.98;
    view.scale = sc;
    view.tx = (s.w - pageW * sc) / 2;
    view.ty = (s.h - pageH * sc) / 2;
    fitted = true;
  }
  function clampView() {
    var s = cssSize();
    if (!pageW) return;
    var pw = pageW * view.scale, ph = pageH * view.scale;
    view.scale = clamp(view.scale, minScale(), maxScale());
    if (view.rot) return;   // v29: 회전(내 방향) 중에는 중심 고정만 하고 가장자리 클램프는 건너뜀
    pw = pageW * view.scale; ph = pageH * view.scale;
    if (pw <= s.w) view.tx = (s.w - pw) / 2;
    else view.tx = clamp(view.tx, s.w - pw, 0);
    if (ph <= s.h) view.ty = (s.h - ph) / 2;
    else view.ty = clamp(view.ty, s.h - ph, 0);
  }
  // v29: view.rot(라디안, 화면 중앙 기준 회전 — DXF 모드 나침반 '내 방향'에서만 사용). rot=0 이면 기존과 100% 동일.
  function cssUnrotate(x, y) {
    var rot = view.rot || 0;
    if (!rot) return { x: x, y: y };
    var s = cssSize(), cx = s.w / 2, cy = s.h / 2;
    var dx = x - cx, dy = y - cy, c = Math.cos(-rot), sn = Math.sin(-rot);
    return { x: cx + dx * c - dy * sn, y: cy + dx * sn + dy * c };
  }
  function cssRotate(x, y) {
    var rot = view.rot || 0;
    if (!rot) return { x: x, y: y };
    var s = cssSize(), cx = s.w / 2, cy = s.h / 2;
    var dx = x - cx, dy = y - cy, c = Math.cos(rot), sn = Math.sin(rot);
    return { x: cx + dx * c - dy * sn, y: cy + dx * sn + dy * c };
  }
  function panBy(dx, dy) {
    var rot = view.rot || 0;
    if (!rot) { view.tx += dx; view.ty += dy; return; }
    var c = Math.cos(-rot), sn = Math.sin(-rot);
    view.tx += dx * c - dy * sn; view.ty += dx * sn + dy * c;
  }
  function toPage(css) { var u = cssUnrotate(css.x, css.y); return { x: (u.x - view.tx) / view.scale, y: (u.y - view.ty) / view.scale }; }
  function pageToCss(px, py) { var q = cssRotate(view.tx + px * view.scale, view.ty + py * view.scale); return { x: q.x, y: q.y }; }
  function localXY(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function zoomAt(cssPt, factor) {
    var ns = clamp(view.scale * factor, minScale(), maxScale());
    var k = ns / view.scale;
    var u = cssUnrotate(cssPt.x, cssPt.y);
    view.tx = u.x - (u.x - view.tx) * k;
    view.ty = u.y - (u.y - view.ty) * k;
    view.scale = ns;
    clampView();
  }
  // 페이지 좌표 → 캔버스(device px) 변환 (회전 포함). rot=0 이면 기존 setTransform 과 동일.
  function setPageTransform(ctx, d, W, H) {
    var rot = view.rot || 0;
    if (!rot) { ctx.setTransform(d * view.scale, 0, 0, d * view.scale, d * view.tx, d * view.ty); return; }
    var s = d * view.scale, c = Math.cos(rot), sn = Math.sin(rot);
    var mx = W * d / 2, my = H * d / 2;
    var e = mx - c * mx + sn * my + d * (c * view.tx - sn * view.ty);
    var f = my - sn * mx - c * my + d * (sn * view.tx + c * view.ty);
    ctx.setTransform(c * s, sn * s, -sn * s, c * s, e, f);
  }

  // ── v10: 마지막 확대/이동 위치 자동 복원 (PDF name+size 기준, 250ms 디바운스) ──
  var VIEW_KEY_PREFIX = 'pdfmark:view:v1|';
  var viewSaveTimer = null;
  var viewDirty = false;
  function viewStoreKey() { return VIEW_KEY_PREFIX + pdfName + '|' + pdfSize; }
  function writeViewState() {
    if (!pdfName || !pageW || !hasDoc()) return;
    try {
      localStorage.setItem(viewStoreKey(), JSON.stringify({ v: 1, scale: view.scale, tx: view.tx, ty: view.ty, savedAt: Date.now() }));
    } catch (e) {}
  }
  function saveViewSoon() {
    if (!pdfName || !pageW || !hasDoc()) return;
    viewDirty = true;
    clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(function () {
      viewSaveTimer = null;
      if (viewDirty) { writeViewState(); viewDirty = false; }
    }, 250);
  }
  function flushViewSave() {
    if (!viewDirty) return;
    clearTimeout(viewSaveTimer);
    viewSaveTimer = null;
    writeViewState();
    viewDirty = false;
  }
  function restoreViewState() {
    if (!pdfName || !pageW) return false;
    var saved = null;
    try {
      var raw = localStorage.getItem(viewStoreKey());
      if (raw) saved = JSON.parse(raw);
    } catch (e) { saved = null; }
    if (!saved || !isFinite(saved.scale) || !isFinite(saved.tx) || !isFinite(saved.ty) || saved.scale <= 0) return false;
    if (saved.scale < minScale() || saved.scale > maxScale()) return false;
    view.scale = saved.scale; view.tx = saved.tx; view.ty = saved.ty;
    fitted = true;
    clampView();
    viewDirty = false;
    return true;
  }
  window.addEventListener('pagehide', flushViewSave);

  // ── 성능: 베이스 레이어(밉맵) + 한 장짜리 오버스캔 선명 프레임 ────────────
  // v6.1: 화면에는 항상 한 소스만 그린다.
  //   · 선명 프레임(sharpFrame)이 현재 뷰포트를 100% 덮으면 → 프레임만
  //   · 아니면 → 베이스(밉맵)만
  //   선명 사각형과 흐린 바탕을 같은 화면에 섞어 그리지 않으므로 갈라짐·경계선이 없다.
  //   이동/확대 중에는 마지막 선명 프레임을 현재 뷰로 변환해 미리 보기(화면 전체가 같은 선명도).
  //   손을 멈추고 ~100ms 뒤 새 뷰 기준 오버스캔 프레임을 한 번에 렌더해 완성됐을 때만 교체한다.
  function frameScreenRect(f) {
    var s = cssSize(), d = dpr();
    var ratio = view.scale / f.view.scale;
    var kx = d * ratio * (f.wCss / f.canvas.width);
    var ky = d * ratio * (f.hCss / f.canvas.height);
    var x0 = d * (view.tx - (f.view.tx + f.padX) * ratio);
    var y0 = d * (view.ty - (f.view.ty + f.padY) * ratio);
    return { x0: x0, y0: y0, x1: x0 + kx * f.canvas.width, y1: y0 + ky * f.canvas.height, kx: kx, ky: ky, ratio: ratio };
  }
  function frameCoversViewport(f, marginX, marginY) {
    if (!f || !f.ready || f.page !== pageNum || f.pageW !== pageW || f.pageH !== pageH) return false;
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    if (W < 2 || H < 2) return false;
    var mx = (marginX || 0) * W * d, my = (marginY || 0) * H * d;
    var r = frameScreenRect(f);
    return r.x0 <= -mx + 0.5 && r.y0 <= -my + 0.5 && r.x1 >= W * d + mx - 0.5 && r.y1 >= H * d + my - 0.5;
  }
  function frameScaleMatches(f) {
    return !!(f && f.view && Math.abs(view.scale - f.view.scale) / f.view.scale <= 0.003);
  }
  function coversViewport(f) {
    return frameScaleMatches(f) && frameCoversViewport(f, 0, 0);
  }
  function baseCoversViewport() {
    if (!baseLayer || !pageW) return false;
    var d = dpr();
    return baseLayer.canvas.width >= pageW * view.scale * d - 0.5;
  }
  // 3단계 밉맵 캐시: 현재 화면의 device px/pt 에 가장 가까운 (과확대 안 되는) 단계 선택
  function buildMips(l0, pw, ph) {
    var levels = [{ canvas: l0, scale: l0.width / pw }];
    var cur = l0;
    for (var i = 1; i < MIP_LEVELS; i++) {
      var nw = Math.max(2, Math.round(cur.width / 2)), nh = Math.max(2, Math.round(cur.height / 2));
      var cv = document.createElement('canvas');
      cv.width = nw; cv.height = nh;
      var c = cv.getContext('2d', { alpha: false });
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, nw, nh);
      c.drawImage(cur, 0, 0, nw, nh);
      levels.push({ canvas: cv, scale: nw / pw });
      cur = cv;
    }
    return levels;
  }
  function pickMipLevel(base) {
    if (!base || !base.levels || !base.levels.length) return -1;
    var need = view.scale * dpr();       // 필요한 device px / page pt
    var best = 0;
    for (var i = 0; i < base.levels.length; i++) {
      if (base.levels[i].scale >= need * 0.999) best = i;
    }
    return best;
  }
  function isViewportSharp() {
    if (!pageW) return false;
    if (vectorReady()) return true;
    if (!baseLayer) return false;
    if (baseCoversViewport()) return true;
    return !!(sharpFrame && coversViewport(sharpFrame));
  }

  // ── 고속 벡터 렌더러 연동 (v6.3) ────────────────────────────────────────
  function vectorReady() {
    return !!(vecPage && vecPage.page === pageNum && vecPage.pageW === pageW && vecPage.pageH === pageH);
  }
  // v8: 범용 도곽박스(닫힌 축정렬 사각형) + 박스 안 글자 라벨 자동 감지
  //  vector.js 지원 여부와 무관하게 PDF.js operatorList + textContent 로 읽는다.
  var sheetBoxes = [];
  var sheetScanToken = 0;
  var sheetScanDone = false;
  function startSheetBoxScan(page, n, pW, pH) {
    var token = ++sheetScanToken;
    sheetScanDone = false;
    sheetBoxes = [];
    if (!page || !pW || !pH) { sheetScanDone = true; return; }
    var p1;
    try { p1 = page.getOperatorList(); } catch (e) { sheetScanDone = true; return; }
    var p2 = getPageTextContent(page, n);   // v23: 페이지별 텍스트 캐시 공유 (도로명 주소 추출에도 재사용)
    Promise.all([p1, p2]).then(function (res) {
      if (token !== sheetScanToken || pageNum !== n) return;
      try { sheetBoxes = detectSheetBoxesGeneric(res[0], res[1], pW, pH); } catch (e) { sheetBoxes = []; }
      sheetScanDone = true;
    }, function () {
      if (token !== sheetScanToken || pageNum !== n) return;
      sheetBoxes = [];
      sheetScanDone = true;
    });
  }
  // ── v23: PDF 텍스트에서 도로명 주소 추출 (페이지별 1회 캐시) ──────────────
  //  · 넘버링을 찍은 자리에서 반경(기본 2.5mm≈7.09pt) 안의 가장 가까운 도로명 주소를 찾는다.
  //  · page.getTextContent() 결과를 viewport 행렬로 페이지 좌표(왼쪽 위 원점, y 아래로)로 변환해
  //    annotations / sheetLabelAt 과 같은 좌표계에서 거리(텍스트 상자까지의 최단 거리)를 잰다.
  var WL_ADDR_RADIUS_MM_DEFAULT = 2.5;
  var MM_TO_PT = 72 / 25.4;
  var pageTextCache = {};      // n -> { page, promise }
  var addrIndexByPage = {};    // n -> { page, status:'pending'|'ready'|'error', addresses:[], waiters:[] }
  function getPageTextContent(page, n) {
    var c = pageTextCache[n];
    if (c && c.page === page) return c.promise;
    var p;
    try { p = page.getTextContent ? page.getTextContent({ disableNormalization: true }) : Promise.resolve({ items: [] }); }
    catch (e) { p = Promise.resolve({ items: [] }); }
    p = (p && p.then) ? p.catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] });
    pageTextCache[n] = { page: page, promise: p };
    return p;
  }
  function resetAddrTextCaches() { pageTextCache = {}; addrIndexByPage = {}; }
  function extractRoadAddresses(tc, page, n) {
    var items = (tc && tc.items) || [];
    var vp = page.getViewport({ scale: 1 });
    var m = vp.transform || [1, 0, 0, -1, 0, vp.height];
    var vsx = Math.hypot(m[0], m[1]) || 1, vsy = Math.hypot(m[2], m[3]) || 1;
    var raw = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || typeof it.str !== 'string') continue;
      var str = it.str.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');   // 하이픈·NBSP 정규화
      if (!str || !str.trim()) continue;
      var tr = it.transform || [1, 0, 0, 1, 0, 0];
      var bx = m[0] * tr[4] + m[2] * tr[5] + m[4];
      var by = m[1] * tr[4] + m[3] * tr[5] + m[5];
      var th = Math.abs(tr[3]) * vsy || Math.abs(it.height || 0) || 0;
      if (!th) th = Math.abs(tr[0]) * vsx || 8;
      var tw = Math.abs(it.width || 0) * vsx;
      if (!tw) tw = str.length * th * 0.6;
      raw.push({ str: str, x0: bx, x1: bx + tw, baseY: by, y0: by - th * 0.85, y1: by + th * 0.25, h: th });
    }
    raw.sort(function (a, b) { return (a.baseY - b.baseY) || (a.x0 - b.x0); });
    var groups = [];
    for (var r = 0; r < raw.length; r++) {
      var it2 = raw[r];
      var g = null;
      for (var gi = 0; gi < groups.length; gi++) {
        var gg = groups[gi];
        if (Math.abs(gg.baseY - it2.baseY) <= Math.max(1.0, Math.min(gg.h, it2.h) * 0.45)) { g = gg; break; }
      }
      if (!g) { g = { baseY: it2.baseY, h: it2.h, items: [] }; groups.push(g); }
      g.items.push(it2);
    }
    var addresses = [];
    var re = /([가-힣A-Za-z0-9]+(?:대로|로|길))\s*(\d+(?:-\d+)?)/g;
    for (var g2 = 0; g2 < groups.length; g2++) {
      var grp = groups[g2];
      grp.items.sort(function (a, b) { return a.x0 - b.x0; });
      var segs = [], cur = null;
      for (var q = 0; q < grp.items.length; q++) {
        var qit = grp.items[q];
        var tol = Math.max(4, Math.min(cur ? cur.h : qit.h, qit.h) * 1.8);
        var gap = cur ? (qit.x0 - cur.x1) : 0;
        if (cur && gap <= tol && gap >= -Math.max(cur.h, qit.h) * 1.5) {
          if (gap > 0.15 && cur.text.length && !/\s$/.test(cur.text) && !/^\s/.test(qit.str)) cur.text += ' ';
          var st0 = cur.text.length;
          cur.text += qit.str;
          cur.spans.push({ start: st0, end: cur.text.length, item: qit });
          cur.x0 = Math.min(cur.x0, qit.x0); cur.x1 = Math.max(cur.x1, qit.x1);
          cur.y0 = Math.min(cur.y0, qit.y0); cur.y1 = Math.max(cur.y1, qit.y1);
        } else {
          cur = { text: qit.str, spans: [{ start: 0, end: qit.str.length, item: qit }],
            x0: qit.x0, x1: qit.x1, y0: qit.y0, y1: qit.y1, h: qit.h };
          segs.push(cur);
        }
      }
      for (var s2 = 0; s2 < segs.length; s2++) {
        var sg = segs[s2];
        re.lastIndex = 0;
        var mm;
        while ((mm = re.exec(sg.text))) {
          var ms = mm.index, me = mm.index + mm[0].length;
          var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (var sp = 0; sp < sg.spans.length; sp++) {
            var span = sg.spans[sp];
            if (span.end <= ms || span.start >= me) continue;
            bx0 = Math.min(bx0, span.item.x0); bx1 = Math.max(bx1, span.item.x1);
            by0 = Math.min(by0, span.item.y0); by1 = Math.max(by1, span.item.y1);
          }
          if (!isFinite(bx0)) { bx0 = sg.x0; by0 = sg.y0; bx1 = sg.x1; by1 = sg.y1; }
          addresses.push({ text: mm[1] + ' ' + mm[2], raw: mm[0], x0: bx0, y0: by0, x1: bx1, y1: by1, page: n });
        }
      }
    }
    return addresses;
  }
  function startAddressScan(page, n) {
    var cached = addrIndexByPage[n];
    if (cached && cached.page === page && cached.status !== 'error') return cached;
    var entry = { page: page, status: 'pending', addresses: [], waiters: [] };
    addrIndexByPage[n] = entry;
    getPageTextContent(page, n).then(function (tc) {
      if (addrIndexByPage[n] !== entry) return;
      try { entry.addresses = extractRoadAddresses(tc, page, n); } catch (e) { entry.addresses = []; }
      entry.status = 'ready';
      var ws = entry.waiters.slice(); entry.waiters = [];
      for (var i = 0; i < ws.length; i++) { try { ws[i](); } catch (e) {} }
    }, function () { if (addrIndexByPage[n] === entry) entry.status = 'error'; });
    return entry;
  }
  function detectSheetBoxesGeneric(ol, tc, pageW, pageH) {
    var out = [];
    var OPS = pdfjsLib.OPS;
    if (!ol || !ol.fnArray) return out;
    var fn = ol.fnArray, args = ol.argsArray;
    var ctm = [1, 0, 0, 1, 0, 0], stack = [];
    function mmul(m, n2) {
      return [m[0] * n2[0] + m[2] * n2[1], m[1] * n2[0] + m[3] * n2[1],
              m[0] * n2[2] + m[2] * n2[3], m[1] * n2[2] + m[3] * n2[3],
              m[0] * n2[4] + m[2] * n2[5] + m[4], m[1] * n2[4] + m[3] * n2[5] + m[5]];
    }
    function P(x, y) { return [ctm[0] * x + ctm[2] * y + ctm[4], pageH - (ctm[1] * x + ctm[3] * y + ctm[5])]; }
    var minW = pageW * 0.03, minH = pageH * 0.03, maxW = pageW * 0.97, maxH = pageH * 0.97;
    var subpaths = [], cur = null;
    function resetPath() { subpaths = []; cur = null; }
    function addMove(x, y) { cur = { pts: [P(x, y)], closed: false, curve: false }; subpaths.push(cur); }
    function addLine(x, y) { if (!cur) addMove(x, y); else cur.pts.push(P(x, y)); }
    function addCurve() { if (cur) cur.curve = true; }
    function addRect(x, y, w, h) {
      if (w < 0) { x += w; w = -w; }
      if (h < 0) { y += h; h = -h; }
      subpaths.push({ pts: [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)], closed: true, curve: false });
    }
    function closeCur() { if (cur) cur.closed = true; }
    var oSave = OPS.save, oRestore = OPS.restore, oTransform = OPS.transform, oCP = OPS.constructPath,
        oStroke = OPS.stroke, oCloseStroke = OPS.closeStroke, oFill = OPS.fill, oEOF = OPS.eoFill,
        oFS = OPS.fillStroke, oEOFS = OPS.eoFillStroke, oCFS = OPS.closeFillStroke, oCEFS = OPS.closeEOFillStroke,
        oEnd = OPS.endPath,
        oMove = OPS.moveTo, oLine = OPS.lineTo, oRect = OPS.rectangle, oClose = OPS.closePath,
        oCurve = OPS.curveTo, oCurve2 = OPS.curveTo2, oCurve3 = OPS.curveTo3;
    function evalPath() {
      for (var si = 0; si < subpaths.length; si++) {
        var sp = subpaths[si];
        if (sp.curve || sp.pts.length < 4) continue;
        var pfirst = sp.pts[0], plast = sp.pts[sp.pts.length - 1];
        var b0 = Infinity, b1 = Infinity, b2 = -Infinity, b3 = -Infinity;
        for (var ii = 0; ii < sp.pts.length; ii++) {
          var q = sp.pts[ii];
          if (q[0] < b0) b0 = q[0]; if (q[0] > b2) b2 = q[0];
          if (q[1] < b1) b1 = q[1]; if (q[1] > b3) b3 = q[1];
        }
        var closedOk = sp.closed || Math.hypot(pfirst[0] - plast[0], pfirst[1] - plast[1]) <= Math.max(0.5, Math.min(b2 - b0, b3 - b1) * 0.01);
        if (!closedOk) continue;
        var ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity;
        for (var i = 0; i < sp.pts.length; i++) {
          var p = sp.pts[i];
          if (p[0] < ax0) ax0 = p[0]; if (p[0] > ax1) ax1 = p[0];
          if (p[1] < ay0) ay0 = p[1]; if (p[1] > ay1) ay1 = p[1];
        }
        var w = ax1 - ax0, h = ay1 - ay0;
        if (!(w >= minW && h >= minH)) continue;
        if (w > maxW || h > maxH) continue;
        if (w / h < 0.2 || w / h > 5) continue;
        var eps = Math.max(0.05, Math.min(w, h) * 0.002);
        var c0 = false, c1 = false, c2 = false, c3 = false, bad = false;
        for (i = 0; i < sp.pts.length; i++) {
          var px = sp.pts[i][0], py = sp.pts[i][1];
          var nL = Math.abs(px - ax0) <= eps, nR = Math.abs(px - ax1) <= eps,
              nT = Math.abs(py - ay0) <= eps, nB = Math.abs(py - ay1) <= eps;
          var onV = (nL || nR) && py >= ay0 - eps && py <= ay1 + eps;
          var onH = (nT || nB) && px >= ax0 - eps && px <= ax1 + eps;
          if (!onV && !onH) { bad = true; break; }
          if (nL && nT) c0 = true; if (nR && nT) c1 = true; if (nR && nB) c2 = true; if (nL && nB) c3 = true;
        }
        if (bad || !(c0 && c1 && c2 && c3)) continue;
        out.push({ x0: ax0, y0: ay0, x1: ax1, y1: ay1, label: '' });
      }
    }
    for (var k = 0; k < fn.length; k++) {
      var code = fn[k], a = args[k];
      if (code === oSave) { stack.push(ctm.slice()); }
      else if (code === oRestore) { var s = stack.pop(); if (s) ctm = s; }
      else if (code === oTransform) { ctm = mmul(ctm, a); }
      else if (code === oCP) {
        var pops = a && a[0], pc = a && a[1], n = 0;
        if (!pops || !pc) continue;
        for (var i2 = 0; i2 < pops.length; i2++) {
          var op = pops[i2];
          if (op === oMove) { addMove(pc[n], pc[n + 1]); n += 2; }
          else if (op === oLine) { addLine(pc[n], pc[n + 1]); n += 2; }
          else if (op === oRect) { addRect(pc[n], pc[n + 1], pc[n + 2], pc[n + 3]); n += 4; }
          else if (op === oCurve) { addCurve(); n += 6; }
          else if (op === oCurve2) { addCurve(); n += 4; }
          else if (op === oCurve3) { addCurve(); n += 4; }
          else if (op === oClose) { closeCur(); }
        }
      }
      else if (code === oMove) addMove(a[0], a[1]);
      else if (code === oLine) addLine(a[0], a[1]);
      else if (code === oRect) addRect(a[0], a[1], a[2], a[3]);
      else if (code === oCurve || code === oCurve2 || code === oCurve3) addCurve();
      else if (code === oClose) closeCur();
      else if (code === oStroke || code === oCloseStroke || code === oFill || code === oEOF ||
               code === oFS || code === oEOFS || code === oCFS || code === oCEFS) { evalPath(); resetPath(); }
      else if (code === oEnd) resetPath();
    }
    // 박스 안 글자 라벨 추출 (박스 높이 대비 충분히 큰 읽을 수 있는 글자를 우선)
    var items = (tc && tc.items) || [];
    var texts = [];
    for (var ti = 0; ti < items.length; ti++) {
      var it = items[ti];
      if (!it || typeof it.str !== 'string') continue;
      var str = it.str.replace(/\s+/g, ' ').trim();
      if (!str) continue;
      var tr = it.transform || [1, 0, 0, 1, 0, 0];
      var th = Math.abs(tr[3]) || it.height || 0;
      if (!th) continue;
      var tw = Math.abs(it.width || 0) || (str.length * th * 0.6);
      var bx0 = tr[4], bx1 = tr[4] + tw;
      var byBase = pageH - tr[5];
      texts.push({ text: str, x0: bx0, y0: byBase - th * 0.85, x1: bx1, y1: byBase + th * 0.25, h: th });
    }
    for (var bi = 0; bi < out.length; bi++) {
      var bx = out[bi];
      var bh = bx.y1 - bx.y0;
      var minHgt = Math.max(6, bh * 0.04);
      var best = null, bestScore = -Infinity;
      for (var tj = 0; tj < texts.length; tj++) {
        var t = texts[tj];
        var cx = (t.x0 + t.x1) / 2, cy = (t.y0 + t.y1) / 2;
        if (cx < bx.x0 || cx > bx.x1 || cy < bx.y0 || cy > bx.y1) continue;
        if (t.text.length > 24) continue;
        if (!/[A-Za-z0-9\uAC00-\uD7A3]/.test(t.text)) continue;
        if (/^[0-9]+$/.test(t.text)) continue;
        if (t.h < minHgt) continue;
        var dcorner = Math.hypot(cx - bx.x0, cy - bx.y0);
        var score = t.h * 1000 - dcorner;
        if (score > bestScore) { bestScore = score; best = t.text; }
      }
      if (best) bx.label = best;
    }
    return out;
  }
  function sheetLabelAt(x, y) {
    for (var i = 0; i < sheetBoxes.length; i++) {
      var b = sheetBoxes[i];
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return b.label || '';
    }
    return '';
  }
  function resetVector() {
    vecToken++;
    vecPage = null;
    vecInfo = { status: 'none', buildMs: 0, wallMs: 0, items: 0, texts: 0, lastMs: 0, lastItems: 0, lastTexts: 0, draws: 0, page: 0, recent: [] };
  }
  function startVectorBuild(page, n, pW, pH) {
    if (!window.PDFMarkVector || !page || !pW || !pH) return;
    var token = ++vecToken;
    vecPage = null;
    vecInfo = { status: 'building', buildMs: 0, wallMs: 0, items: 0, texts: 0, lastMs: 0, lastItems: 0, lastTexts: 0, draws: 0, page: n, recent: [] };
    var t0 = performance.now();
    var docRef = pdfJsDoc;
    window.PDFMarkVector.build(page, docRef, pW, pH).then(function (res) {
      if (token !== vecToken || pageNum !== n) return;
      if (!res || res.unsupported) {
        // 지원하지 않는 PDF → 기존 PDF.js 프레임 파이프라인으로 안전하게
        vecInfo.status = 'unsupported';
        vecInfo.reason = res && res.unsupported ? res.unsupported : 'unknown';
        vecInfo.wallMs = Math.round(performance.now() - t0);
        draw();
        onViewChanged();
        return;
      }
      res.page = n;
      vecPage = res;
      vecInfo.status = 'ready';
      vecInfo.buildMs = res.stats.buildMs;
      vecInfo.wallMs = Math.round(performance.now() - t0);
      vecInfo.items = res.stats.items;
      vecInfo.texts = res.stats.texts;
      // 벡터가 준비되었으니 남은 PDF.js 프레임 렌더·디바운스 정리
      cancelDetailRender();
      clearTimeout(sharpenTimer); sharpenTimer = null;
      draw();
    }, function (err) {
      if (token !== vecToken || pageNum !== n) return;
      console.warn('vector build failed → PDF.js fallback', err);
      vecInfo.status = 'unsupported';
      vecInfo.reason = String(err && err.message || err);
      draw();
      onViewChanged();
    });
  }
  function cancelDetailRender() {
    if (detailTask) {
      var t = detailTask;
      detailTask = null;
      try { t.cancel(); } catch (e) {}
      perf.cancelled++;
    }
    detailCam = null;
    detailToken++;
  }
  // 진행 중(또는 막 완성한) 프레임의 카메라가 지금 화면을 그대로 덮는가?
  // → 그렇다면 취소하지 않고 완료를 기다린다(폰에서 탭·미세 이동이 렌더를 계속 죽이던 문제 방지).
  function camStillCovers(cam) {
    if (!cam || !cam.scale) return false;
    var s = cssSize(), W = s.w, H = s.h;
    if (W < 2 || H < 2) return false;
    if (Math.abs(view.scale - cam.scale) / cam.scale > 0.003) return false;
    var ratio = view.scale / cam.scale;
    var x0 = view.tx - (cam.tx + cam.padX) * ratio;
    var x1 = x0 + (cam.W + 2 * cam.padX) * ratio;
    var y0 = view.ty - (cam.ty + cam.padY) * ratio;
    var y1 = y0 + (cam.H + 2 * cam.padY) * ratio;
    return x0 <= 0.5 && y0 <= 0.5 && x1 >= W - 0.5 && y1 >= H - 0.5;
  }
  function requestSharpen(delay) {
    clearTimeout(sharpenTimer);
    sharpenTimer = setTimeout(function () { sharpenTimer = null; runSharpen(); }, delay == null ? SHARPEN_DELAY : delay);
  }
  function scheduleSharpen(delay) {
    // 진행 중인 렌더가 지금 화면을 그대로 덮으면 취소하지 않는다.
    if (detailTask && !camStillCovers(detailCam)) cancelDetailRender();
    requestSharpen(delay);
  }
  function sharpenNow() {
    clearTimeout(sharpenTimer);
    sharpenTimer = null;
    cancelDetailRender();
    runSharpen();
  }
  function onViewChanged() {
    // v10: 팬/줌이 바뀔 때마다 250ms 디바운스로 화면 위치 저장
    saveViewSoon();
    if (isDxfMode()) return;   // v29: DXF 모드는 매 프레임 직접 그리므로 PDF 프레임 예약 불필요
    // 벡터 렌더러가 준비됐으면 매 프레임 직접 그리므로 PDF.js 프레임 예약이 필요 없다.
    if (vectorReady()) {
      if (detailTask) cancelDetailRender();
      else { clearTimeout(sharpenTimer); sharpenTimer = null; }
      return;
    }
    // 탭·심볼·넘버링·그리기·도구 전환·제스처 종료 등은 카메라가 실제로 바뀌지 않았으면
    // 진행 중인 PDF 렌더를 취소하지 않는다.
    if (detailTask) {
      if (camStillCovers(detailCam)) return; // 이 렌더가 끝나면 지금 화면을 그대로 덮는다 → 기다린다
      cancelDetailRender();
    }
    // 이미 선명 프레임이 지금 화면을 100% 덮고 배율도 같으면 새 렌더가 필요 없다.
    if (!baseCoversViewport() && sharpFrame && frameScaleMatches(sharpFrame) && frameCoversViewport(sharpFrame, 0, 0)) return;
    requestSharpen();
  }
  function runSharpen() {
    if (isDxfMode()) { draw(); return; }
    if (!pageProxy || !pageW || busyCount > 0) return;
    if (vectorReady()) { draw(); return; }
    // 손가락이 화면에 있는 동안에는 PDF 렌더를 시작하지 않는다.
    // (느린 폰에서 손가락 사이사이에 렌더가 시작됐다가 다음 move 에 취소되는 반복 → 버벅임·흐림 고착 방지)
    if (pointers.size > 0) return;
    var s = cssSize();
    if (s.w < 2 || s.h < 2) return;
    if (baseCoversViewport()) { draw(); return; } // 베이스가 1:1 이상이면 이미 선명
    if (detailTask && camStillCovers(detailCam)) return; // 진행 중인 렌더가 곧 지금 화면을 덮는다
    // 같은 배율의 선명 프레임이 뷰포트를 100% 덮으면 다시 그리지 않는다(0ms).
    if (sharpFrame && frameScaleMatches(sharpFrame) && frameCoversViewport(sharpFrame, FRAME_ACCEPT_MARGIN, FRAME_ACCEPT_MARGIN)) { draw(); return; }
    startFrameRender();
  }
  function startFrameRender() {
    if (!pageProxy || !pageW) return;
    var s = cssSize(), W = s.w, H = s.h;
    if (W < 2 || H < 2) return;
    cancelDetailRender(); // 여기까지 왔다는 것은 진행 중 렌더가 지금 화면을 덮지 못한다는 뜻
    var token = ++detailToken;
    var padX = W * (OVERSCAN - 1) / 2, padY = H * (OVERSCAN - 1) / 2;
    var wCss = W + padX * 2, hCss = H + padY * 2;
    // 실제 Android 폰(DPR3)에서도 빠르게: 선명 프레임 렌더 DPR 은 최대 2.0.
    // 메인 캔버스는 DPR3 그대로라 주석·심볼·얇은 선은 1:1 기기 픽셀로 선명하다.
    var dEff = Math.min(dpr(), SHARP_DPR_CAP);
    if (wCss * hCss * dEff * dEff > DETAIL_MAX_PIXELS) dEff = Math.sqrt(DETAIL_MAX_PIXELS / (wCss * hCss));
    if (dEff < 0.5) dEff = 0.5;
    var cw = Math.max(2, Math.ceil(wCss * dEff)), ch = Math.max(2, Math.ceil(hCss * dEff));
    var off = document.createElement('canvas');
    off.width = cw; off.height = ch;
    var octx = off.getContext('2d');
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, cw, ch);
    var v0 = { scale: view.scale, tx: view.tx, ty: view.ty };
    var cam = { scale: v0.scale, tx: v0.tx, ty: v0.ty, W: W, H: H, padX: padX, padY: padY };
    var p0 = pageNum, pw0 = pageW, ph0 = pageH;
    var t0 = performance.now();
    var task;
    try {
      var vp = pageProxy.getViewport({ scale: v0.scale * dEff });
      var trans = [1, 0, 0, 1, (v0.tx + padX) * dEff, (v0.ty + padY) * dEff];
      task = pageProxy.render({ canvasContext: octx, viewport: vp, transform: trans, background: '#ffffff' });
    } catch (e) {
      console.error('frame render error', e);
      if (detailRetries < 2) { detailRetries++; requestSharpen(300); }
      return;
    }
    perf.detailRenders++;
    detailTask = task;
    detailCam = cam;
    task.promise.then(function () {
      if (detailTask === task) { detailTask = null; detailCam = null; }
      if (token !== detailToken) return;
      // 완성된 오버스캔 프레임 전체를 한 번에 교체 (부분 반영·페더 없음)
      var frame = {
        canvas: off, view: v0, padX: padX, padY: padY, wCss: wCss, hCss: hCss,
        dpr: dEff, page: p0, pageW: pw0, pageH: ph0, ready: true,
        ms: Math.round(performance.now() - t0)
      };
      perf.detailMs.push(frame.ms);
      detailRetries = 0;
      sharpFrame = frame;
      usageClock++;
      draw();
      // 렌더 완료 사이에 카메라가 조금 더 움직여 이 프레임이 화면을 못 덮으면 바로 다음 프레임을 그린다.
      if (!frameCoversViewport(frame, 0, 0)) requestSharpen(0);
    }, function (err) {
      if (detailTask === task) { detailTask = null; detailCam = null; }
      if (err && err.name === 'RenderingCancelledException') return;
      // 조용히 묻지 않는다: 로그 + 자동 재시도(최대 2회) → 흐린 채로 영구 고착 방지
      console.error('frame render failed', err);
      if (token === detailToken && detailRetries < 2) {
        detailRetries++;
        requestSharpen(300);
      }
    });
  }
  function renderBase(n) {
    return new Promise(function (resolve) {
      var token = ++baseTaskToken;
      if (baseTask) { try { baseTask.cancel(); } catch (e) {} baseTask = null; }
      var p = pageProxy;
      var sc = Math.min(1, BASE_MAX_SIDE / Math.max(pageW, pageH));
      if (pageW * sc * pageH * sc > BASE_MAX_PIXELS) sc = Math.sqrt(BASE_MAX_PIXELS / (pageW * pageH));
      var cw = Math.max(2, Math.ceil(pageW * sc)), ch = Math.max(2, Math.ceil(pageH * sc));
      var cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      var c = cv.getContext('2d', { alpha: false });
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, cw, ch);
      var vp = p.getViewport({ scale: sc });
      var t0 = performance.now();
      var task;
      try {
        task = p.render({ canvasContext: c, viewport: vp, background: '#ffffff' });
      } catch (e) { resolve(false); return; }
      baseTask = task;
      task.promise.then(function () {
        if (baseTask === task) baseTask = null;
        if (token !== baseTaskToken) { resolve(false); return; }
        var levels = buildMips(cv, pageW, pageH);
        var base = { canvas: cv, scale: sc, levels: levels, pageW: pageW, pageH: pageH, pageNum: n };
        baseCache[n] = base;
        mipCache[n] = { levels: levels, pageW: pageW, pageH: pageH };
        var keys = Object.keys(baseCache);
        if (keys.length > 4) { delete baseCache[keys[0]]; delete mipCache[keys[0]]; }
        if (n === pageNum) baseLayer = base;
        perf.baseMs = Math.round(performance.now() - t0);
        draw();
        resolve(true);
      }, function (err) {
        if (baseTask === task) baseTask = null;
        if (err && err.name === 'RenderingCancelledException') { resolve(false); return; }
        console.warn('base render failed', err);
        resolve(false);
      });
    });
  }

  // ── 그리기 ─────────────────────────────────────────────────────────────
  function drawSharpFrame(f) {
    var r = frameScreenRect(f);
    var s = cssSize(), W = s.w, H = s.h, d = dpr();
    if (r.x1 < 0 || r.y1 < 0 || r.x0 > W * d || r.y0 > H * d) return;
    ctx2d.save();
    var exact = Math.abs(r.kx - 1) < 1e-3 && Math.abs(r.ky - 1) < 1e-3;
    if (exact) {
      // 1:1 기기 픽셀 복사: 정수 픽셀에 리샘플링 없이 그대로 (CAD 가는 선 유지)
      ctx2d.setTransform(1, 0, 0, 1, Math.round(r.x0), Math.round(r.y0));
      ctx2d.imageSmoothingEnabled = false;
      ctx2d.drawImage(f.canvas, 0, 0);
    } else {
      ctx2d.setTransform(r.kx, 0, 0, r.ky, r.x0, r.y0);
      ctx2d.imageSmoothingEnabled = true;
      ctx2d.imageSmoothingQuality = 'high';
      ctx2d.drawImage(f.canvas, 0, 0);
    }
    ctx2d.restore();
  }

  function draw() {
    var s = cssSize();
    var W = s.w, H = s.h, d = dpr();
    var pw = Math.round(W * d), ph = Math.round(H * d);
    if (pw < 2 || ph < 2) return;
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

    var ctx = ctx2d;
    lastDrawSource = 'none';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 0, pw, ph);

    if (pageW > 0) {
      if (isDxfMode()) {
        // v29 DXF 모드: 흰 종이 위에 DXF 를 페이지 좌표(회전 포함)로 직접 그린다
        lastDrawSource = 'dxf';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pw, ph);
        var c0 = toPage({ x: 0, y: 0 }), c1 = toPage({ x: W, y: 0 }), c2 = toPage({ x: 0, y: H }), c3 = toPage({ x: W, y: H });
        var visPage = {
          x0: Math.min(c0.x, c1.x, c2.x, c3.x), x1: Math.max(c0.x, c1.x, c2.x, c3.x),
          y0: Math.min(c0.y, c1.y, c2.y, c3.y), y1: Math.max(c0.y, c1.y, c2.y, c3.y)
        };
        setPageTransform(ctx, d, W, H);
        var tdx0 = performance.now();
        lastDxfDraw = window.PDFMarkDXF.drawBase(ctx, visPage, view);
        lastDxfDraw.ms = Math.round((performance.now() - tdx0) * 100) / 100;
      } else {
      var px = view.tx * d, py = view.ty * d, pwPx = pageW * view.scale * d, phPx = pageH * view.scale * d;
      ctx.save();
      ctx.beginPath();
      ctx.rect(px, py, pwPx, phPx);
      ctx.clip();

      // 화면에는 항상 한 소스만: 고속 벡터(선명) 또는 선명 프레임(뷰포트 100% 덮음) 또는 베이스(밉맵)
      var useVec = vectorReady() && !(baseLayer && baseCoversViewport());
      if (useVec) {
        lastMipLevel = -1;
        lastDrawSource = 'vector';
        var vres = window.PDFMarkVector.draw(ctx, vecPage, view, d, W, H);
        vecInfo.lastMs = vres.ms;
        vecInfo.lastItems = vres.items;
        vecInfo.lastTexts = vres.texts;
        vecInfo.draws++;
        if (vecInfo.recent.length >= 240) vecInfo.recent.shift();
        vecInfo.recent.push(Math.round(vres.ms * 100) / 100);
      } else {
      var useFrame = !!(sharpFrame && frameCoversViewport(sharpFrame, 0, 0));
      if (baseCoversViewport() && !(useFrame && frameScaleMatches(sharpFrame))) useFrame = false;
      if (useFrame) {
        lastMipLevel = -1;
        lastDrawSource = 'frame';
        drawSharpFrame(sharpFrame);
      } else if (baseLayer && baseLayer.pageW === pageW) {
        lastDrawSource = 'base';
        var lvl = pickMipLevel(baseLayer);
        lastMipLevel = lvl;
        var tex = (lvl >= 0 && baseLayer.levels && baseLayer.levels[lvl]) ? baseLayer.levels[lvl].canvas : baseLayer.canvas;
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.setTransform(pwPx / tex.width, 0, 0, phPx / tex.height, px, py);
        ctx.drawImage(tex, 0, 0);
        ctx.restore();
      } else { 
        lastMipLevel = -1;
        lastDrawSource = 'white';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px, py, pwPx, phPx);
      }
      }
      ctx.restore();
      }

      // 주석 (페이지 좌표계; 1 unit = 1 pt at scale 1)
      setPageTransform(ctx, d, W, H);
      for (var k = 0; k < annotations.length; k++) {
        var a = annotations[k];
        if (a.page === pageNum) drawAnnotation(ctx, a);
      }
      // v21 #5: 사진 부족(<2장) 번호 옆 빨간 점 — 화면 오버레이 전용 (PDF·DXF 저장에는 들어가지 않는다)
      for (var kd = 0; kd < annotations.length; kd++) {
        var ad = annotations[kd];
        if (ad.page === pageNum && ad.type === 'number') drawPhotoShortDot(ctx, ad);
      }
      // v27: 조사완료 빨간 원 (넘버링 큰 원 + 선택 글자 작은 원) — 화면 오버레이 전용
      if (doneHighlight.enabled) drawSurveyDoneRings(ctx);
      // v21 #1: 번호 검색 이동 직후 잠깐 빨간 펄스 링 (화면 전용)
      if (searchPulse && searchPulse.page === pageNum) drawSearchPulse(ctx);
      if (single && single.mode === 'drag' && single.armed && single.ann && single.ann.page === pageNum) drawDragHighlight(ctx, single.ann);
      if (draftPoly && draftPoly.page === pageNum) drawDraftPoly(ctx);
      if (activeDraw && activeDraw.page === pageNum) drawPenStroke(ctx, activeDraw, null);
      if (vertexEdit) {
        var va = findAnnByUid(vertexEdit.uid);
        if (va && va.page === pageNum) drawVertexHandles(ctx, va);
      }
      // v29: DXF 모드 GPS '내 위치' 파란 점 + 나침반 부채꼴 (페이지 좌표계)
      if (isDxfMode()) window.PDFMarkDXF.drawGps(ctx, view);
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      if (rotating) drawRotateGuide(ctx, d);
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  function drawAnnotation(ctx, a) {
    if (a.type === 'symbol') Symbols.drawOnCanvas(ctx, a);
    else if (a.type === 'polyline') {
      strokePolyline(ctx, effectivePts(a), kindColor(a.kind), linePtWidth(a.kind), !!a.closed);    } else if (a.type === 'pen') {
      drawPenStroke(ctx, a, kindColor(a.kind));
    } else if (a.type === 'text') {
      drawTextBox(ctx, a);
    } else if (a.type === 'number') {
      drawNumberBox(ctx, a);
    }
  }

  function strokePolyline(ctx, pts, color, width, closed) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (closed && pts.length >= 2) ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPenStroke(ctx, a, colorOverride) {
    var p = a.pts;
    if (!p || !p.length) return;
    var col = colorOverride || kindColor(a.kind);
    var pw = linePtWidth(a.kind);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = pw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (p.length < 2) {
      ctx.beginPath();
      ctx.arc(p[0][0], p[0][1], pw / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.length === 2) {
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      ctx.lineTo(p[1][0], p[1][1]);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      for (var i = 1; i < p.length - 1; i++) {
        var mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
        ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
      }
      ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSnapRing(ctx, symAnn) {
    var cx = symAnn.cx, cy = symAnn.cy;
    var basePx = (symAnn.sym === 'gate' ? 0.9 : 0.62) * symAnn.size * view.scale;
    var R = (Math.max(basePx, 20) + 5) / view.scale;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 3.2 / view.scale;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 1.8 / view.scale;
    ctx.setLineDash([5 / view.scale, 4 / view.scale]);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // v9: 300ms 꾹 눌러 이동 잠금이 풀린 오브젝트에 대한은 시각 안내 (점선 파랑 테두리)
  function drawDragHighlight(ctx, a) {
    ctx.save();
    var pad = 4 / view.scale;
    ctx.strokeStyle = '#2563EB';
    ctx.fillStyle = 'rgba(37, 99, 235, .10)';
    ctx.lineWidth = 1.8 / view.scale;
    ctx.setLineDash([6 / view.scale, 4 / view.scale]);
    if (a.type === 'symbol') {
      var R = Math.max(0.62 * a.size, 18 / view.scale) + pad;
      ctx.beginPath();
      ctx.arc(a.cx, a.cy, R, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    } else {
      var b = getCenteredBox(a);
      ctx.beginPath();
      ctx.rect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCrosshair(ctx, hx, hy, col) {
    var ring = 12 / view.scale, arm = 19 / view.scale;
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.5 / view.scale;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(hx, hy, ring, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
    ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8 / view.scale;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(hx, hy, ring, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(hx - arm, hy); ctx.lineTo(hx + arm, hy);
    ctx.moveTo(hx, hy - arm); ctx.lineTo(hx, hy + arm);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx, hy, 2.4 / view.scale, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.restore();
  }

  function drawDraftPoly(ctx) {
    var pts = draftPoly.pts;
    if (!pts.length) return;
    var st = lineStyle(draftPoly.kind);
    var col = kindColor(draftPoly.kind);
    var lw = linePtWidth(draftPoly.kind);
    var hover = draftPoly.hover ? [draftPoly.hover.x, draftPoly.hover.y] : null;
    var disp = trimPolylinePts(pts, draftPoly.startSym, draftPoly.endSym, hover, draftPoly.kind);

    var scrLw = lw; // 완성 선과 같은 굵기(0.03pt / 추정 0.06pt)로 미리 보기
    ctx.save();
    if (disp.length > 1) {
      ctx.strokeStyle = col;
      ctx.lineWidth = scrLw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(disp[0][0], disp[0][1]);
      for (var i = 1; i < disp.length; i++) ctx.lineTo(disp[i][0], disp[i][1]);
      ctx.stroke();
    }
    // 꼭짓점 마커
    var r = Math.max(7, Math.min(15, lw * view.scale * 0.5 + 4)) / view.scale;
    var rw = 2.2 / view.scale;
    for (var k = 0; k < disp.length; k++) {
      ctx.beginPath();
      ctx.arc(disp[k][0], disp[k][1], r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = rw;
      ctx.strokeStyle = col;
      ctx.stroke();
    }
    // 고무줄 미리보기 + 십자선
    if (draftPoly.hover) {
      var hx = draftPoly.hover.x, hy = draftPoly.hover.y;
      var last = disp[disp.length - 1];
      var endX = hx, endY = hy;
      var hs = null;
      if (st && st.snap) {
        hs = findSnapSymbol({ x: hx, y: hy }, draftPoly.startSym);
        if (hs) drawSnapRing(ctx, hs);
      }
      // 가상으로 꽂았을 때의 결과 (심볼 경계 + 파란 추정관거 교차 트림 반영)
      var tmpRaw = clonePts(pts);
      tmpRaw.push([hx, hy]);
      var tmpDisp = trimPolylinePts(tmpRaw, draftPoly.startSym, hs ? hs.uid : null, null, draftPoly.kind);
      if (tmpDisp.length >= 2) {
        endX = tmpDisp[tmpDisp.length - 1][0];
        endY = tmpDisp[tmpDisp.length - 1][1];
      }
      var bandLw = Math.max(lw * view.scale, 2.0) / view.scale;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = col;
      ctx.lineWidth = bandLw;
      ctx.lineCap = 'butt';
      ctx.setLineDash([9 / view.scale, 6 / view.scale]);
      ctx.beginPath();
      ctx.moveTo(last[0], last[1]);
      ctx.lineTo(endX, endY);
      ctx.stroke();
      ctx.restore();
      drawCrosshair(ctx, hx, hy, col);
    }
    ctx.restore();
  }

  function drawRotateGuide(ctx, d) {
    var ann = rotating ? findAnnByUid(rotating.uid) : null;
    if (!ann) return;
    var rc = pageToCss(ann.cx, ann.cy);
    var cxp = rc.x, cyp = rc.y;
    var halfW = 84.044 * (ann.size / 100) * view.scale;
    var halfH = 19.32 * (ann.size / 100) * view.scale;
    var R = Math.max(58, Math.max(halfW, halfH) * 0.78 + 28);
    ctx.save();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.beginPath();
    ctx.arc(cxp, cyp, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 4.4;
    ctx.setLineDash([7, 6]);
    ctx.stroke();
    ctx.strokeStyle = '#a983ff';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.setLineDash([]);
    var rot = ann.rot || 0;
    var hx = cxp + R * Math.sin(rot), hy = cyp - R * Math.cos(rot);
    ctx.beginPath();
    ctx.moveTo(cxp, cyp);
    ctx.lineTo(hx, hy);
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = '#a983ff';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx, hy, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#4f1b87';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    // 회전 화살표 (손잡이 위 작은 호)
    var deg = Math.round(((-rot * 180 / Math.PI) % 360 + 360) % 360);
    var label = deg + '°';
    ctx.font = '800 13px ' + FONT;
    var tw = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(13,17,24,.9)';
    roundRectPath(ctx, hx - tw / 2, hy - 38, tw, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, hx, hy - 26);
    ctx.restore();
  }

  // ── 글자 측정/그리기 ───────────────────────────────────────────────────
  var measureCtx = null;
  function getMeasureCtx() {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    return measureCtx;
  }
  function fontString(size) { return '600 ' + size + 'px ' + FONT; }
  function measureText(text, size) {
    var mc = getMeasureCtx();
    mc.font = fontString(size);
    var lines = String(text).split(/\r?\n/);
    if (!lines.length) lines = [''];
    var w = 0;
    for (var i = 0; i < lines.length; i++) {
      var ww = mc.measureText(lines[i] || ' ').width;
      if (ww > w) w = ww;
    }
    var lineH = size * 1.26, pad = size * 0.26;
    return { lines: lines, lineH: lineH, pad: pad, w: w + pad * 2, h: lines.length * lineH + pad * 2 };
  }
  // 모든 글자(넘버링·글자)는 탭한 좌표 (a.x, a.y) 가 정확한 중앙 중심(MIDDLE_CENTER)
  function getCenteredBox(a) {
    var m = measureText(a.text, a.size);
    return { x: a.x - m.w / 2, y: a.y - m.h / 2, w: m.w, h: m.h, lines: m.lines, lineH: m.lineH, pad: m.pad };
  }
  function getTextBox(a) { return getCenteredBox(a); }
  function getNumberBox(a) { return getCenteredBox(a); }
  function drawCenteredText(ctx, a, color) {
    var b = getCenteredBox(a);
    ctx.save();
    if (a.bg) {
      ctx.fillStyle = '#ffffff';
      roundRectPath(ctx, b.x, b.y, b.w, b.h, a.size * 0.18);
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.font = fontString(a.size);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    var n = b.lines.length;
    var cy0 = a.y - (n - 1) * b.lineH / 2;
    for (var i = 0; i < n; i++) ctx.fillText(b.lines[i], a.x, cy0 + i * b.lineH);
    ctx.restore();
  }
  function drawTextBox(ctx, a) { drawCenteredText(ctx, a, TEXT_STYLE.color); }
  function drawNumberBox(ctx, a) { drawCenteredText(ctx, a, NUMBER_STYLE.color); }

  // ── 파일 열기 ──────────────────────────────────────────────────────────
  fileInput.addEventListener('change', function () {
    var f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    // v29: .dxf 는 DXF 모드로 자동 전환, .pdf 는 기존 PDF 모드 그대로
    if (/\.dxf$/i.test(f.name || '')) loadDxfFile(f);
    else loadPdfFile(f);
  });

  function loadPdfFile(file) {
    setBusy(true, 'PDF 여는 중…');
    var reader = new FileReader();
    reader.onload = function () {
      var bytes = new Uint8Array(reader.result);
      openPdfBytes(bytes, file.name, file.size).catch(function (err) {
        console.error(err);
        setBusy(false);
        showInfo('열 수 없어요', '이 PDF를 열지 못했어요: ' + (err && err.message ? err.message : err));
      });
    };
    reader.onerror = function () { setBusy(false); showInfo('열 수 없어요', '파일을 읽지 못했어요.'); };
    reader.readAsArrayBuffer(file);
  }

  // ── v29: DXF 모드 열기 ───────────────────────────────────────────────
  function loadDxfFile(file) {
    setBusy(true, 'DXF 여는 중…');
    var reader = new FileReader();
    reader.onload = function () {
      var bytes = new Uint8Array(reader.result);
      openDxfBytes(bytes, file.name, file.size);
    };
    reader.onerror = function () { setBusy(false); showInfo('열 수 없어요', '파일을 읽지 못했어요.'); };
    reader.readAsArrayBuffer(file);
  }

  function resetDocState() {
    wl = null;
    loadWorklog();
    if (worklogOpen) renderWorklog();
    annotations = []; history = []; redoStack = []; draftPoly = null; activeDraw = null; single = null; gesture = null; rotating = null;
    vertexEdit = null; cancelLongPress();
    numbering = { base: null, lastPlaced: null };
    lastStampedSymbolId = null; pendingDup = null;
    pendingNumberPlace = null; cancelNumberJump(); searchPulse = null;
    updateNumberBadge(); updateRotateHint(); updateUndoBtn(); updatePolyBar(); updateVertexBar();
    pageProxy = null; pageW = 0; pageH = 0; fitted = false;
    baseCache = {}; mipCache = {}; baseLayer = null; sharpFrame = null;
    cancelDetailRender(); baseTaskToken++;
    resetVector();
    resetAddrTextCaches();
    if (baseTask) { try { baseTask.cancel(); } catch (e) {} baseTask = null; }
  }

  function openDxfBytes(bytes, name, size, persist) {
    if (pdfJsDoc) { try { pdfJsDoc.destroy(); } catch (e) {} }
    if (window.PDFMarkDXF) { try { window.PDFMarkDXF.deactivate(); } catch (e) {} }
    pdfJsDoc = null; pdfBytes = null;
    docMode = 'dxf';
    dxfBytes = bytes;
    pdfName = name || 'drawing.dxf';
    pdfSize = size || bytes.length;
    resetDocState();
    view.rot = 0;
    // setBusy(true) 는 호출한 쪽(loadDxfFile / restoreLastPdf)이 이미 걸었다 — 중복으로 걸지 않는다
    return new Promise(function (resolve) {
      setTimeout(function () {
        try {
          if (!window.PDFMarkDXF) throw new Error('DXF 엔진을 불러오지 못했어요');
          var stats = window.PDFMarkDXF.parseAndIndex(bytes);
          pageW = stats.pageW; pageH = stats.pageH; numPages = 1; pageNum = 1;
          pageSelect.innerHTML = ''; pageSelect.hidden = true;
          emptyState.hidden = true; saveBtn.disabled = false;
          toolbar.classList.remove('disabled');
          // 도엽(도곽) 박스·도로명 주소 — DXF TEXT/MTEXT 에서 직접 검색한 것
          sheetBoxes = window.PDFMarkDXF.getSheetBoxes(); sheetScanDone = true;
          addrIndexByPage[1] = { page: 1, status: 'ready', addresses: window.PDFMarkDXF.getAddresses(), waiters: [] };
          window.PDFMarkDXF.activate();
          fitView();
          restoreViewState();
          restoreAutosave();
          setBusy(false);
          draw();
          updateFindBtn();
          toast(pdfName + ' 열었어요');
          if (persist !== false) idbSavePdf(bytes, pdfName, pdfSize, 'dxf');
          resolve(true);
        } catch (err) {
          console.error(err);
          docMode = 'pdf'; dxfBytes = null;
          try { window.PDFMarkDXF.deactivate(); } catch (e) {}
          setBusy(false);
          showInfo('열 수 없어요', '이 DXF를 열지 못했어요: ' + (err && err.message ? err.message : err));
          resolve(false);
        }
      }, 40);
    });
  }

  function openPdfBytes(bytes, name, size, persist) {
    if (pdfJsDoc) { try { pdfJsDoc.destroy(); } catch (e) {} }
    if (docMode === 'dxf') {
      docMode = 'pdf'; dxfBytes = null; view.rot = 0;
      try { if (window.PDFMarkDXF) window.PDFMarkDXF.deactivate(); } catch (e) {}
    }
    pdfBytes = bytes;
    pdfName = name || 'drawing.pdf';
    pdfSize = size || bytes.length;
    // v12: PDF마다 자기 전용 작업일보를 다시 불러온다 (없으면 빈 작업일보부터)
    wl = null;
    loadWorklog();
    if (worklogOpen) renderWorklog();
    annotations = []; history = []; redoStack = []; draftPoly = null; activeDraw = null; single = null; gesture = null; rotating = null;
    vertexEdit = null; cancelLongPress();
    numbering = { base: null, lastPlaced: null };
    lastStampedSymbolId = null; pendingDup = null;
    pendingNumberPlace = null; cancelNumberJump(); searchPulse = null;
    updateNumberBadge(); updateRotateHint(); updateUndoBtn(); updatePolyBar(); updateVertexBar();
    pageProxy = null; pageW = 0; pageH = 0; fitted = false;
    baseCache = {}; mipCache = {}; baseLayer = null; sharpFrame = null;
    cancelDetailRender(); baseTaskToken++;
    resetVector();
    resetAddrTextCaches();   // v23: 도로명 주소 텍스트 캐시도 새 PDF용으로 비운다
    if (baseTask) { try { baseTask.cancel(); } catch (e) {} baseTask = null; }

    return pdfjsLib.getDocument({ data: bytes.slice(0) }).promise.then(function (doc) {
      pdfJsDoc = doc;
      numPages = doc.numPages;
      pageSelect.innerHTML = '';
      for (var i = 1; i <= numPages; i++) {
        var o = document.createElement('option');
        o.value = String(i); o.textContent = i + ' / ' + numPages + '쪽';
        pageSelect.appendChild(o);
      }
      pageSelect.hidden = numPages <= 1;
      pageNum = 1;
      emptyState.hidden = true;
      saveBtn.disabled = false;
      toolbar.classList.remove('disabled');
      return loadPage(1);
    }).then(function () {
      restoreViewState();
      restoreAutosave();
      setBusy(false);
      draw();
      sharpenNow();
      updateFindBtn();
      toast(pdfName + ' 열었어요');
      if (persist !== false) idbSavePdf(bytes, pdfName, pdfSize, 'pdf');
    });
  }

  function loadPage(n) {
    return pdfJsDoc.getPage(n).then(function (p) {
      pageProxy = p;
      var vp = p.getViewport({ scale: 1 });
      pageW = vp.width; pageH = vp.height;
      startSheetBoxScan(p, n, pageW, pageH);
      startAddressScan(p, n);   // v23: 도로명 주소 자동 입력용 텍스트 인덱스
      var prevScale = view.scale, prevTx = view.tx, prevTy = view.ty;
      if (!fitted) fitView();
      else {
        view.scale = clamp(prevScale, minScale(), maxScale());
        view.tx = prevTx; view.ty = prevTy; clampView();
      }
      draftPoly = null; activeDraw = null; single = null; rotating = null;
      updateRotateHint(); updatePolyBar();
      cancelDetailRender();
      if (!(sharpFrame && sharpFrame.page === n && sharpFrame.pageW === pageW && sharpFrame.pageH === pageH)) sharpFrame = null;
      baseLayer = (baseCache[n] && baseCache[n].pageW === pageW) ? baseCache[n] : null;
      pageSelect.value = String(n);
      updateNumberBadge();
      draw();
      var needVec = !(vecPage && vecPage.page === n && vecPage.pageW === pageW && vecPage.pageH === pageH);
      if (baseLayer) {
        if (needVec) startVectorBuild(p, n, pageW, pageH);
        return true;
      }
      setBusy(true, '도면 그리는 중…');
      return renderBase(n).then(function (ok) {
        setBusy(false); if (ok) draw();
        // 베이스 렌더가 끝난 뒤(operatorList 는 이미 만들어짐) 벡터 인덱싱 시작 → 빠르게 준비됨
        if (needVec) startVectorBuild(p, n, pageW, pageH);
        return ok;
      });
    });
  }

  pageSelect.addEventListener('change', function () {
    var n = parseInt(pageSelect.value, 10) || 1;
    if (n === pageNum) return;
    pageNum = n;
    draftPoly = null; vertexEdit = null; updatePolyBar(); updateVertexBar();
    setBusy(true, '쪽 불러오는 중…');
    loadPage(n).then(function () { setBusy(false); autosave(); sharpenNow(); });
  });

  // ── 자동 저장 ──────────────────────────────────────────────────────────
  function storageKey() { return 'pdfmark:v1|' + pdfName + '|' + pdfSize; }
  var saveTimer = null;
  function writeAutosave() {
    if (!pdfName) return;
    try {
      localStorage.setItem(storageKey(), JSON.stringify({
        v: 3, annotations: annotations, page: pageNum,
        numberBase: numbering.base, lastPlacedText: numbering.lastPlaced, lastPlacedNumber: (numbering.lastPlaced != null ? parseInt(String(numbering.lastPlaced).replace(/[^0-9]/g, ''), 10) : null),
        savedAt: Date.now()
      }));
    } catch (e) {}
  }
  function autosave() {
    if (!pdfName) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeAutosave, 120);
  }
  function normalizeAnnotations() {
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (!a.uid) a.uid = uid();
      if (a.type === 'polyline') {
        if (!a.kind) a.kind = 'est-poly';
        a.width = linePtWidth(a.kind);                // 고정 굵기 강제 (연결관·배수관·NEW 0.03 / 추정 0.06)
        a.color = kindColor(a.kind);                  // 고정 레이어 색 강제
        a.closed = !!a.closed;
      } else if (a.type === 'pen') {
        if (!a.kind) a.kind = 'est-pen';
        a.width = linePtWidth(a.kind);
        a.color = kindColor(a.kind);
      } else if (a.type === 'symbol') {
        if (a.rot == null) a.rot = 0;
        a.size = curSymbolSize();
        a.color = SYMBOL_COLOR;
      } else if (a.type === 'text') {
        a.size = curTextSize();
        a.color = TEXT_STYLE.color;
      } else if (a.type === 'number') {
        a.size = curNumberSize();
        a.color = NUMBER_STYLE.color;
      }
    }
  }
  function restoreAutosave() {
    try {
      var raw = localStorage.getItem(storageKey());
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data) return;
      if (Array.isArray(data.annotations) && data.annotations.length) {
        annotations = data.annotations;
        normalizeAnnotations();
        toast('이전에 그린 내용 ' + annotations.length + '개를 불러왔어요');
      }
      if (typeof data.numberBase === 'number') numbering.base = data.numberBase;
      else if (typeof data.nextNumber === 'number') numbering.base = data.nextNumber;
      if (typeof data.lastPlacedText === 'string') numbering.lastPlaced = data.lastPlacedText;
      else if (typeof data.lastPlacedNumber === 'number') numbering.lastPlaced = String(data.lastPlacedNumber);
      else if (typeof data.lastPlaced === 'string' || typeof data.lastPlaced === 'number') numbering.lastPlaced = String(data.lastPlaced);
      updateNumberBadge();
      if (data.page && data.page >= 1 && data.page <= numPages && data.page !== pageNum) {
        pageNum = data.page;
        pageSelect.value = String(pageNum);
        loadPage(pageNum).then(function () { draw(); sharpenNow(); });
      }
    } catch (e) {}
  }

  // ── 히스토리 / 되돌리기 / 다시 실행 (v8) ──────────────────────────────
  function pushHistory() {
    history.push(JSON.stringify(annotations));
    if (history.length > 80) history.shift();
    redoStack = [];
    updateUndoBtn();
  }
  function updateUndoBtn() { if (undoBtn) undoBtn.disabled = history.length === 0; if (redoBtn) redoBtn.disabled = redoStack.length === 0; }   // v31: [↷] 버튼 삭제 → null 가드
  function undo() {
    if (!history.length) return;
    redoStack.push(JSON.stringify(annotations));
    if (redoStack.length > 80) redoStack.shift();
    annotations = JSON.parse(history.pop());
    normalizeAnnotations();
    activeDraw = null; single = null;
    if (rotating && !findAnnByUid(rotating.uid)) { rotating = null; updateRotateHint(); }
    if (vertexEdit && !findAnnByUid(vertexEdit.uid)) { vertexEdit = null; updateVertexBar(); }
    updateNumberBadge();
    commit();
    toast('되돌렸어요');
  }
  function redo() {
    if (!redoStack.length) return;
    history.push(JSON.stringify(annotations));
    if (history.length > 80) history.shift();
    annotations = JSON.parse(redoStack.pop());
    normalizeAnnotations();
    activeDraw = null; single = null;
    if (rotating && !findAnnByUid(rotating.uid)) { rotating = null; updateRotateHint(); }
    if (vertexEdit && !findAnnByUid(vertexEdit.uid)) { vertexEdit = null; updateVertexBar(); }
    updateNumberBadge();
    commit();
    toast('다시 실행했어요');
  }
  undoBtn.addEventListener('click', undo);
  if (redoBtn) redoBtn.addEventListener('click', redo);   // v31: [↷] 버튼 삭제(핸들러는 보존)

  function commit(save) {
    updateNumberBadge();
    draw();
    if (save !== false) autosave();
    updateUndoBtn();
  }

  // ── 심볼 선택 트레이 (v22: 7칸 확대 + 받이 3종 펼침 팝업 / v23: 번호 1~9 재배치·아래 이름 제거) ──
  //  왼쪽→오른쪽: 주방(1) · 수세식(2) · 정화조(3) · 마당수도(4) · 대문(5) · 수거식(6) · 받이(7/8/9)
  var TRAY_ORDER = [0, 1, 2, 6, 7, 8, 3];
  var TRAY_GROUP_SLOT = 6;              // 7번째 칸 = 받이 그룹
  var BASIN_INDEXES = [3, 4, 5];        // Symbols.SYMBOLS: 3 오수받이(cx) · 4 집수받이(jipsu) · 5 우수받이(slash)
  function trayBasinIndex() {
    return BASIN_INDEXES.indexOf(currentSymbol) >= 0 ? currentSymbol : 3;
  }
  function trayItemHtml(sym, isGroup) {
    // v23: 메인 7칸 트레이에서는 아래 한글 이름을 빼고 왼쪽 위 번호만 남긴다 (아이콘을 더 크게)
    return '<span class="tnum">' + sym.num + '</span>' + Symbols.svgFor(sym.id, 44, { tray: true }) +
      (isGroup ? '<span class="tray-more" aria-hidden="true">▲</span>' : '');
  }
  function updateTrayGroupSlot() {
    var slotBtn = trayItems.querySelector('.tray-item[data-slot="' + TRAY_GROUP_SLOT + '"]');
    if (!slotBtn) return;
    var idx = trayBasinIndex();
    var sym = Symbols.SYMBOLS[idx];
    slotBtn.dataset.idx = String(idx);
    slotBtn.setAttribute('aria-label', sym.name);
    slotBtn.title = sym.name;
    slotBtn.innerHTML = trayItemHtml(sym, true);
  }
  function selectSymbol(idx) {
    if (currentSymbol !== idx) {
      currentSymbol = idx;
      lastStampedSymbolId = null;   // v7 A안: 다른 심볼을 고르면 연속 입력 확인 초기화
    }
    var curBasin = BASIN_INDEXES.indexOf(currentSymbol) >= 0;
    Array.prototype.forEach.call(trayItems.children, function (el) {
      var slot = parseInt(el.dataset.slot, 10);
      var i = parseInt(el.dataset.idx, 10);
      var on = slot === TRAY_GROUP_SLOT ? curBasin : (i === currentSymbol);
      el.classList.toggle('on', on);
    });
    updateTrayGroupSlot();
    Array.prototype.forEach.call(trayPopupItems ? trayPopupItems.children : [], function (b) {
      b.classList.toggle('on', parseInt(b.dataset.idx, 10) === currentSymbol);
    });
    if (rotating) cancelRotating();
    vibrate(8);
  }
  function buildTrayPopup() {
    if (!trayPopupItems) return;
    trayPopupItems.innerHTML = '';
    BASIN_INDEXES.forEach(function (idx) {
      var sym = Symbols.SYMBOLS[idx];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tray-pop-btn' + (idx === currentSymbol ? ' on' : '');
      b.dataset.idx = String(idx);
      b.setAttribute('aria-label', sym.name);
      // v23: 받이 팝업은 왼쪽 위 번호(7/8/9) + 한글 이름을 함께 보여 3종을 바로 구분한다
      b.innerHTML = '<span class="tnum">' + sym.num + '</span>' + Symbols.svgFor(sym.id, 44, { tray: true }) +
        '<span class="tray-pop-label">' + sym.name + '</span>';
      b.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        selectSymbol(idx);
        closeTrayPopup();
      });
      trayPopupItems.appendChild(b);
    });
  }
  function positionTrayPopup() {
    if (!trayPopup || trayPopup.hidden) return;
    var slot = trayItems.querySelector('.tray-item[data-slot="' + TRAY_GROUP_SLOT + '"]');
    if (!slot) return;
    var trayR = symbolTray.getBoundingClientRect();
    var slotR = slot.getBoundingClientRect();
    var popW = trayPopup.offsetWidth;
    var slotCx = slotR.left + slotR.width / 2 - trayR.left;
    var left = Math.round(slotCx - popW / 2);
    var minL = 6, maxL = Math.max(minL, trayR.width - popW - 6);
    left = Math.min(maxL, Math.max(minL, left));
    trayPopup.style.left = left + 'px';
    if (trayPopupArrow) {
      var arrowCx = Math.min(popW - 16, Math.max(16, slotCx - left));
      trayPopupArrow.style.left = Math.round(arrowCx - 6) + 'px';
    }
  }
  function openTrayPopup() {
    if (!trayPopup) return;
    trayPopup.hidden = false;
    var showIdx = trayBasinIndex();
    Array.prototype.forEach.call(trayPopupItems.children, function (b) {
      b.classList.toggle('on', parseInt(b.dataset.idx, 10) === showIdx);
    });
    positionTrayPopup();
    vibrate(8);
  }
  function closeTrayPopup() {
    if (trayPopup && !trayPopup.hidden) trayPopup.hidden = true;
  }
  function toggleTrayPopup() {
    if (!trayPopup) return;
    if (trayPopup.hidden) openTrayPopup(); else closeTrayPopup();
  }
  function buildTray() {
    trayItems.innerHTML = '';
    TRAY_ORDER.forEach(function (idx, slot) {
      var sym = Symbols.SYMBOLS[idx];
      var isGroup = slot === TRAY_GROUP_SLOT;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tray-item' + (isGroup ? (BASIN_INDEXES.indexOf(currentSymbol) >= 0 ? ' on' : '') : (idx === currentSymbol ? ' on' : ''));
      b.dataset.slot = String(slot);
      b.dataset.idx = String(idx);
      b.setAttribute('aria-label', sym.name);
      b.title = sym.name;
      b.innerHTML = trayItemHtml(sym, isGroup);
      b.addEventListener('click', function () {
        if (isGroup) { toggleTrayPopup(); return; }
        if (trayPopup && !trayPopup.hidden) closeTrayPopup();
        selectSymbol(idx);
      });
      trayItems.appendChild(b);
    });
    buildTrayPopup();
  }
  // 팝업 밖(도면·툴바·모달 등)을 누르면 팝업을 닫는다 (캡처 단계)
  document.addEventListener('pointerdown', function (e) {
    if (!trayPopup || trayPopup.hidden) return;
    var t = e.target;
    if (trayPopup.contains(t)) return;
    var slot = trayItems.querySelector('.tray-item[data-slot="' + TRAY_GROUP_SLOT + '"]');
    if (slot && slot.contains(t)) return;
    closeTrayPopup();
  }, true);

  // ── 도구 전환 ──────────────────────────────────────────────────────────
  function isFreehandPen() { return tool === 'pen' && (penMode === 'est-pen' || penMode === 'new-pen'); }
  function isPolyTool() { return tool === 'link' || tool === 'drain' || (tool === 'pen' && !isFreehandPen()); }

  function cancelRotating(saveCommit) {
    if (!rotating) return;
    rotating = null;
    updateRotateHint();
    if (saveCommit !== false) commit();
  }
  function updateRotateHint() { rotateHint.hidden = !rotating; }
  function updatePenMenu() {
    penMenu.hidden = !(tool === 'pen' && hasDoc());
    penOpts.forEach(function (b) { b.classList.toggle('on', b.dataset.pen === penMode); });
  }

  function setTool(name) {
    closeTrayPopup();   // v22: 도구를 바꿀 때 받이 팝업도 닫는다
    if (tool === name) { updatePenMenu(); return; }
    lastStampedSymbolId = null;   // v7 A안: 다른 도구/탭으로 전환하면 연속 입력 확인 초기화
    if (rotating) cancelRotating();
    if (vertexEdit) exitVertexEdit(false);
    cancelLongPress();
    if (draftPoly) draftPoly = null;
    if (single && single.mode === 'pen') finishPen(single.ann);
    single = null; activeDraw = null;
    tool = name;
    stage.dataset.tool = name;
    Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
      b.classList.toggle('active', b.dataset.tool === name);
    });
    symbolTray.hidden = !(name === 'symbol' && hasDoc());
    stage.classList.toggle('pen-active', name === 'pen');
    updatePenMenu();
    updatePolyBar();
    draw();
  }
  Array.prototype.forEach.call(document.querySelectorAll('#toolbar .tool'), function (b) {
    b.addEventListener('click', function () {
      if (!hasDoc()) return;
      var name = b.dataset.tool;
      if (name === 'numbering') {
        if (tool === 'numbering') {
          // 활성 탭을 다시 누르면 다음 번호를 직접 바꿀 수 있는 모달
          openNumberModal(true);
        } else {
          setTool('numbering');
          if (numbering.base == null) openNumberModal(false);
        }
        return;
      }
      if (name === 'pen') {
        setTool('pen');
        updatePenMenu();
        return;
      }
      if (name === 'text') {
        // v22 #3: 글자 버튼을 누르면 곧바로 글자 입력·선택창을 연다 (도면 탭 전에 먼저 고름)
        if (tool !== 'text') setTool('text');
        openTextModal(null);
        return;
      }
      setTool(name);
    });
  });
  penOpts.forEach(function (b) {
    b.addEventListener('click', function () {
      lastStampedSymbolId = null;   // v7 A안: 펜 종류를 쓰면 다른 작업으로 간주
      var pm = b.dataset.pen;
      if (penMode !== pm) {
        if (draftPoly) draftPoly = null;
        if (single && single.mode === 'pen') { activeDraw = null; single = null; }
        penMode = pm;
      }
      if (rotating) cancelRotating();
      updatePenMenu(); updatePolyBar(); draw(); vibrate(8);
    });
  });

  function updatePolyBar() {
    var show = !vertexEdit && !!draftPoly && draftPoly.pts.length > 0 && isPolyTool();
    polyBar.hidden = !show;
    if (show) {
      polyUndoBtn.disabled = draftPoly.pts.length === 0;
      polyDoneBtn.disabled = draftPoly.pts.length < 2;
      var canClose = draftPoly.kind === 'new-poly' && draftPoly.pts.length >= 2;
      polyCloseBtn.hidden = !canClose;
      polyCloseBtn.disabled = !canClose;
    } else {
      polyCloseBtn.hidden = true;
    }
  }
  function updateVertexBar() { vertexBar.hidden = !vertexEdit; }
  polyUndoBtn.addEventListener('click', function () {
    if (!draftPoly) return;
    draftPoly.pts.pop();
    draftPoly.endSym = null;
    if (!draftPoly.pts.length) draftPoly = null;
    updatePolyBar(); draw();
  });
  polyCancelBtn.addEventListener('click', function () {
    draftPoly = null; updatePolyBar(); draw();
  });
  polyDoneBtn.addEventListener('click', function () { finishPoly(false); });
  polyCloseBtn.addEventListener('click', function () {
    if (!draftPoly || draftPoly.kind !== 'new-poly' || draftPoly.pts.length < 2) return;
    finishPoly(true);
  });
  vertexDoneBtn.addEventListener('click', function () {
    exitVertexEdit(true);
  });
  vertexDeleteBtn.addEventListener('click', function () {
    if (!vertexEdit) return;
    var a = findAnnByUid(vertexEdit.uid);
    vertexEdit = null; updateVertexBar();
    if (a) deleteAnnotation(a); else draw();
  });

  // ── 넘버링 — 빈 번호 자동 채우기 + 머리말/자릿수 + 재탭 시 수동 변경 (v7) ──
  var NUM_PREFIX_KEY = 'numPrefixEnabled';
  var NUM_PREFIX_TEXT_KEY = 'numPrefix';
  var NUM_PAD_KEY = 'numPadDigits';
  var numberCfg = { enabled: false, prefix: '', padDigits: 3 };
  var numberDraft = null;
  function loadNumberCfg() {
    try {
      var en = localStorage.getItem(NUM_PREFIX_KEY);
      numberCfg.enabled = (en === 'true' || en === '1');
      var p = localStorage.getItem(NUM_PREFIX_TEXT_KEY);
      numberCfg.prefix = p == null ? '' : String(p);
      var pd = parseInt(localStorage.getItem(NUM_PAD_KEY) || '3', 10);
      numberCfg.padDigits = (pd === 4) ? 4 : 3;
    } catch (e) {}
  }
  function saveNumberCfg() {
    try {
      localStorage.setItem(NUM_PREFIX_KEY, numberCfg.enabled ? 'true' : 'false');
      localStorage.setItem(NUM_PREFIX_TEXT_KEY, numberCfg.prefix);
      localStorage.setItem(NUM_PAD_KEY, String(numberCfg.padDigits));
    } catch (e) {}
  }
  function activeNumPrefix(cfg) {
    cfg = cfg || numberCfg;
    return cfg.enabled ? String(cfg.prefix || '').trim() : '';
  }
  function numPadDigits(cfg) { cfg = cfg || numberCfg; return cfg.padDigits === 4 ? 4 : 3; }
  function formatNumber(n, cfg) {
    cfg = cfg || numberCfg;
    var p = activeNumPrefix(cfg);
    if (!p) return String(n);
    var s = String(n);
    var pad = numPadDigits(cfg);
    while (s.length < pad) s = '0' + s;
    return p + '-' + s;
  }
  function numberPreviewText(cfg, startNum) {
    var n = (startNum && startNum >= 1) ? startNum : 1;
    var p = activeNumPrefix(cfg);
    if (!p) {
      // v8: 머리말이 비어 있으면 HT 예시로 어떻게 보이는지 안내
      var ex = String((cfg && cfg.prefix) || '').trim() || 'HT';
      if (numPadDigits(cfg) === 4) return '미리보기 예: ' + ex + '-0001, ' + ex + '-0002 ... ' + ex + '-1000';
      return '미리보기 예: ' + ex + '-001, ' + ex + '-002 ... ' + ex + '-100 (천단위 ' + ex + '-0001 ...)';
    }
    var pad = numPadDigits(cfg);
    var head = [formatNumber(n, cfg), formatNumber(n + 1, cfg)];
    var milestones = pad === 4 ? [10, 100, 1000] : [10, 100];
    for (var k = 0; k < milestones.length; k++) {
      if (milestones[k] >= n + 2) head.push(formatNumber(milestones[k], cfg));
    }
    if (head.length > 2) return '미리보기: ' + head[0] + ', ' + head[1] + ' ... ' + head.slice(2).join(' ... ');
    return '미리보기: ' + head.join(', ') + ' ...';
  }
  function numberTextMatchesPrefix(a, p) {
    var t = String(a && a.text != null ? a.text : '');
    if (t.indexOf(p + '-') !== 0) return false;
    return /^[0-9]+$/.test(t.slice(p.length + 1));
  }
  function computeNextNumber() {
    if (numbering.base == null) return null;
    var p = activeNumPrefix();
    var used = {};
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type !== 'number' || a.page !== pageNum || typeof a.num !== 'number') continue;
      if (p) { if (numberTextMatchesPrefix(a, p)) used[a.num] = true; }
      else { if (/^[0-9]+$/.test(String(a.text != null ? a.text : ''))) used[a.num] = true; }
    }
    var n = numbering.base;
    while (used[n]) n++;
    return n;
  }
  function updateNumberBadge() {
    var next = computeNextNumber();
    numbering.next = next;
    if (next == null) {
      numberBadge.hidden = true;
      numberBadge.textContent = '';
    } else {
      numberBadge.hidden = false;
      numberBadge.textContent = formatNumber(next);
    }
  }
  function syncNumberModalUI() {
    if (!numberDraft) return;
    numPrefixEnabled.checked = !!numberDraft.enabled;
    if (numPrefixInput.value !== numberDraft.prefix) numPrefixInput.value = numberDraft.prefix || '';
    var isThousand = numberDraft.padDigits === 4;
    numUnitHundred.classList.toggle('on', !isThousand);
    numUnitThousand.classList.toggle('on', isThousand);
    numUnitHundred.setAttribute('aria-pressed', !isThousand ? 'true' : 'false');
    numUnitThousand.setAttribute('aria-pressed', isThousand ? 'true' : 'false');
    var n = parseInt(String(numberInput.value).replace(/[^0-9]/g, ''), 10);
    numPreview.textContent = numberPreviewText(numberDraft, (!n || n < 1) ? 1 : n);
  }
  function openNumberModal(reset) {
    numberResetMode = !!reset;
    numberTitle.textContent = '다음 번호 재설정 (최초 설정 동일)';
    var cur = reset ? computeNextNumber() : (numbering.base != null ? numbering.base : 1);
    if (cur == null) cur = numbering.base != null ? numbering.base : 1;
    numberInput.value = String(cur);
    numberInput.placeholder = '예: 1';
    numberHelp.textContent = '입력한 번호부터 빈 번호를 자동으로 채웁니다.';
    numberDraft = { enabled: !!numberCfg.enabled, prefix: numberCfg.prefix || '', padDigits: numberCfg.padDigits === 4 ? 4 : 3 };
    syncNumberModalUI();
    clearPointers();
    markModalOpen(numberModal);
    // v10: 넘버링 창을 열 때는 어떤 입력칸에도 자동 포커스하지 않는다 — 모바일 키보드는 입력칸을 직접 탭했을 때만 올라온다.
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  }
  function closeNumberModal() { markModalClosed(numberModal); numberResetMode = false; numberDraft = null; }
  numberCancel.addEventListener('click', function () { closeNumberModal(); });
  numPrefixEnabled.addEventListener('change', function () {
    if (!numberDraft) return;
    numberDraft.enabled = !!numPrefixEnabled.checked;
    syncNumberModalUI();
  });
  numPrefixInput.addEventListener('input', function () {
    if (!numberDraft) return;
    numberDraft.prefix = numPrefixInput.value;
    syncNumberModalUI();
  });
  numUnitHundred.addEventListener('click', function () {
    if (!numberDraft) return;
    numberDraft.padDigits = 3;
    syncNumberModalUI();
  });
  numUnitThousand.addEventListener('click', function () {
    if (!numberDraft) return;
    numberDraft.padDigits = 4;
    syncNumberModalUI();
  });
  numberInput.addEventListener('input', function () { syncNumberModalUI(); });
  numberOk.addEventListener('click', function () {
    if (!modalClickAllowed(numberModal)) return;
    var v = parseInt(String(numberInput.value).replace(/[^0-9]/g, ''), 10);
    if (!v || v < 1) { toast('번호를 입력해 주세요'); return; }
    var wasReset = numberResetMode;
    if (numberDraft) {
      numberCfg.enabled = !!numberDraft.enabled;
      numberCfg.prefix = String(numberDraft.prefix || '').trim();
      numberCfg.padDigits = numberDraft.padDigits === 4 ? 4 : 3;
      saveNumberCfg();
    }
    numbering.base = v;
    updateNumberBadge();
    closeNumberModal();
    autosave();
    vibrate(10);
    var nxt = computeNextNumber();
    toast(wasReset ? ('다음 번호 ' + (nxt == null ? formatNumber(v) : formatNumber(nxt))) : ('시작 번호 ' + formatNumber(v)));
  });
  numberInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); numberOk.click(); }
  });
  numPrefixInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') e.preventDefault();
  });
  numberModal.addEventListener('click', function (e) { if (e.target === numberModal && modalClickAllowed(numberModal)) closeNumberModal(); });

  function placeNumber(p) {
    var n = computeNextNumber();
    if (n == null) return;
    var text = formatNumber(n);
    pushHistory();
    var sheetLabel = sheetLabelAt(p.x, p.y);
    var ann = {
      type: 'number', uid: uid(), page: pageNum, x: p.x, y: p.y,
      text: text, num: n, size: curNumberSize(), color: NUMBER_STYLE.color
    };
    if (sheetLabel) ann.sheetLabel = sheetLabel;   // v8: 도곽박스 라벨 → 작업일보 도엽번호 자동
    annotations.push(ann);
    numbering.lastPlaced = text;
    updateNumberBadge();
    if (autoFillOn()) findAndApplyRoadAddress(ann, p);   // v23 #2: 반경 안 가장 가까운 도로명 주소 자동 입력
    commit();
    vibrate(12);
  }

  // ── v23 #2: 넘버링 자리에서 가까운 도로명 주소 자동 입력 ─────────────────
  //  · 자동 모드에서만, 반경(wl.header.addrRadiusMm, 기본 2.5mm) 안의 가장 가까운 주소 하나를 고른다.
  //  · 반경 안에 없으면 비워 둔다 (멀리 있는 이웃 주소를 가져오지 않는다).
  //  · 작업일보 col.roadAddr 이 이미 비어 있지 않으면(수동 입력 포함) 절대 덮어쓰지 않는다.
  function roadAddrAtPoint(p) {
    var idx = addrIndexByPage[pageNum];
    if (!idx || idx.status !== 'ready') return null;
    var limit = wlAddrRadiusPt();
    var best = null, bestD = Infinity;
    for (var i = 0; i < idx.addresses.length; i++) {
      var a = idx.addresses[i];
      if (a.page !== pageNum) continue;
      var dx = p.x < a.x0 ? (a.x0 - p.x) : (p.x > a.x1 ? (p.x - a.x1) : 0);
      var dy = p.y < a.y0 ? (a.y0 - p.y) : (p.y > a.y1 ? (p.y - a.y1) : 0);
      var d = Math.hypot(dx, dy);
      if (d <= limit + 1e-9 && d < bestD) { bestD = d; best = a; }
    }
    if (!best) return null;
    return { text: best.text, dist: bestD, x0: best.x0, y0: best.y0, x1: best.x1, y1: best.y1 };
  }
  function wlApplyRoadAddrFromAnn(ann) {
    if (!ann || !ann.roadAddr || !wl || !wl.cols) return false;
    var text = ann.text;
    var changed = false;
    wl.cols.forEach(function (c, ci) {
      var serial = String(c.serial || '').trim();
      var match = serial ? (serial === text) : (wlAutoSerial(ci) === text);
      if (!match) return;
      if (String(c.roadAddr || '').trim() !== '') return;   // 이미 적힌 주소는 덮어쓰지 않는다
      c.roadAddr = ann.roadAddr;
      changed = true;
      if (worklogOpen) wlUpdateCell(ci, 'roadAddr');
    });
    if (changed) saveWorklog();
    return changed;
  }
  function findAndApplyRoadAddress(ann, p) {
    if (!autoFillOn()) return;
    var apply = function () {
      if (annotations.indexOf(ann) < 0) return;
      var hit = roadAddrAtPoint(p);
      if (!hit) return;
      ann.roadAddr = hit.text;
      ann.addrDist = Math.round(hit.dist * 100) / 100;
      wlApplyRoadAddrFromAnn(ann);
      autosave();
    };
    var idx = addrIndexByPage[pageNum];
    if (idx && idx.status === 'ready') { apply(); return; }
    if (idx && idx.status === 'pending') idx.waiters.push(apply);
  }

  // ── 모달 공통 (v6.3) ───────────────────────────────────────────────────
  // 캔버스 탭(pointerup) 안에서 모달을 바로 띄우면, 브라우저가 그 탭의 호환 click 을
  // 같은 좌표로 뒤이어 보내는데 그 위치에 방금 뜬 모달 버튼/배경이 있어서 바로 눌린다.
  // (선택창이 닫힌 뒤 그 자리를 다시 누르면 캔버스 탭 → 모달 다시 열림 → click 이 프리셋을
  //  바로 눌러 같은 글자가 계속 찍히던 버그) → 캔버스 탭에서는 40ms 뒤에 열고,
  //  열린 직후 150ms 동안의 클릭은 무시한다.
  var MODAL_OPEN_DELAY = 40;
  var MODAL_CLICK_GUARD_MS = 150;
  var deferredOpenTimer = null;
  function openModalLater(fn) {
    clearTimeout(deferredOpenTimer);
    deferredOpenTimer = setTimeout(function () { deferredOpenTimer = null; fn(); }, MODAL_OPEN_DELAY);
  }
  function markModalOpen(el) {
    el._openedAt = performance.now();
    el.hidden = false;
    el.setAttribute('data-open', '1');
    updateFindBtn();   // v21: 모달이 열리면 [찾기] 숨김
  }
  function markModalClosed(el) {
    // v10: 사진 모달이 어떤 경로로든 숨겨지면 카메라 트랙을 즉시 전부 정지
    // v18: 촬영 저장 중이면 정지를 저장 완료까지 미룬다 (takePhoto 가 트랙 정지로 실패하지 않게)
    if (el === photoModal) {
      if (photoShotBusy) photoCloseAfterShot = true;
      else stopPhotoCamera();
    }
    el.hidden = true;
    el.setAttribute('data-open', '0');
    el._openedAt = 0;
    if (el === photoModal) { resetPhotoThumb(); draw(); }   // v21: 썸네일 정리 + 사진 부족 점 즉시 갱신
    updateFindBtn();   // v21: 모달이 닫히면 [찾기] 다시 표시
  }
  // v21: 모든 모달이 닫혀 있고 PDF가 열려 있을 때만 [찾기] 버튼 표시
  function anyModalOpen() {
    var list = [textModal, numberModal, saveModal, infoModal, dupSymbolModal, photoModal, photoResetModal,
      wlModal, wlSettingsModal, wlRowModal, wlDelRowModal, wlDelColModal, searchModal, photoWarnModal, backConfirmModal,
      driveBackupModal, restoreConfirmModal, wlHelpModal];
    for (var i = 0; i < list.length; i++) { if (list[i] && !list[i].hidden) return true; }
    return false;
  }
  function updateFindBtn() {
    if (!findBtn) return;
    var pinLocked = pinLock && !pinLock.hidden;
    findBtn.hidden = !(hasDoc() && pageW && !worklogOpen && !pinLocked && !anyModalOpen());
  }
  function modalClickAllowed(el) {
    if (!el || el.hidden) return false;
    return performance.now() - (el._openedAt || 0) > MODAL_CLICK_GUARD_MS;
  }
  function closeTopModal() {
    if (restoreConfirmModal && !restoreConfirmModal.hidden) { cancelRestoreConfirm(); return true; }
    if (driveBackupModal && !driveBackupModal.hidden) { declineDriveBackup(); return true; }
    if (backConfirmModal && !backConfirmModal.hidden) { closeBackConfirm(); return true; }
    if (searchModal && !searchModal.hidden) { closeSearchModal(); return true; }
    if (photoWarnModal && !photoWarnModal.hidden) { cancelPhotoWarn(); return true; }
    if (!dupSymbolModal.hidden) { closeDupModal(false); return true; }
    if (photoResetModal && !photoResetModal.hidden) { closePhotoResetConfirm(); return true; }
    if (!photoModal.hidden) { closePhotoModal(); return true; }
    if (wlDelColModal && !wlDelColModal.hidden) { closeWlDelColModal(); return true; }
    if (!wlDelRowModal.hidden) { closeWlDelRowModal(); return true; }
    if (!wlRowModal.hidden) { markModalClosed(wlRowModal); return true; }
    if (!wlModal.hidden) { closeWlModal(); return true; }
    if (wlHelpModal && !wlHelpModal.hidden) { closeWlHelp(); return true; }
    if (!wlSettingsModal.hidden) { markModalClosed(wlSettingsModal); return true; }
    if (!textModal.hidden) { closeTextModal(); return true; }
    if (!numberModal.hidden) { closeNumberModal(); return true; }
    if (!saveModal.hidden) { markModalClosed(saveModal); return true; }
    if (!infoModal.hidden) { markModalClosed(infoModal); infoConfirm = null; return true; }
    return false;
  }
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'Esc') {
      if (trayPopup && !trayPopup.hidden) { closeTrayPopup(); e.preventDefault(); return; }
      if (closeTopModal()) e.preventDefault();
    }
  });

  // ── 글자 모달 ──────────────────────────────────────────────────────────
  function buildTextPresets() {
    function fill(rowEl, labels) {
      rowEl.innerHTML = '';
      labels.forEach(function (label) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'preset-chip' + (label === '부속' ? ' special' : '');
        b.dataset.preset = label;
        b.textContent = label;
        b.addEventListener('click', function () {
          if (!modalClickAllowed(textModal)) return;
          // v27: 조사완료 모드 — 글자 배치 대신 “빨간 원으로 같이 표시할 글자 종류” 다중 선택 토글
          if (textSurveyDone && textSurveyDone.checked) { toggleSurveyLabel(label); return; }
          if (pendingText) { placeTextFromChip(label); return; }   // 도면 탭해서 연 경우: 바로 배치 (기존)
          // v22: 글자 버튼에서 먼저 연 경우: 고른 글자를 대기시키고 닫은 뒤 도면 탭으로 배치
          var text = label;
          if (label === '부속' && numbering.lastPlaced != null) text = String(numbering.lastPlaced) + '부속';
          setPendingTextChoice(text, textBg.checked);
        });
        rowEl.appendChild(b);
      });
    }
    fill(textPresetRow1, PRESET_ROW1);
    fill(textPresetRow2, PRESET_ROW2);
  }
  function openTextModal(p) {
    clearPointers();
    pendingText = p || null;
    if (pendingText) {
      // 도면을 탭해서 연 경우(기존 흐름): 직접 입력은 빈칸부터
      textInput.value = '';
      textBg.checked = false;
    } else {
      // v22: 글자 버튼을 먼저 눌러 연 경우 — 대기 중인 글자가 있으면 미리 채워 바꿀 수 있게
      textInput.value = pendingTextChoice ? pendingTextChoice.text : '';
      textBg.checked = !!(pendingTextChoice && pendingTextChoice.bg);
    }
    // v27: 저장된 조사완료 체크·선택 칩 상태 복원
    if (textSurveyDone) textSurveyDone.checked = !!doneHighlight.enabled;
    doneHighlightDraft = doneHighlight.labels.slice();
    applySurveyChipUi();
    // 자동 포커스 금지 — 안드로이드 소프트 키보드는 '직접 입력' 칸을 직접 탭했을 때만 올라온다
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
    markModalOpen(textModal);
  }
  // ── v27: 조사완료 빨간 원 오버레이 ────────────────────────────────────
  //  · 넘버링 원: [찾기] 강조 원과 같은 반지름 (jumpHighlightRadius 공유)
  //  · 글자 원: 넘버링 원 반지름의 60% · 부속은 'HT-001부속'처럼 포함된 글자도 매칭
  //  · 화면 오버레이 전용 — annotations / PDF / DXF / 백업 JSON 에는 들어가지 않는다
  function loadDoneHighlight() {
    try {
      var raw = localStorage.getItem(DONE_HIGHLIGHT_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && typeof d === 'object') {
        doneHighlight.enabled = !!d.enabled;
        doneHighlight.labels = Array.isArray(d.labels)
          ? d.labels.map(function (s) { return String(s); }).filter(function (s) { return !!s && ALL_TEXT_PRESETS.indexOf(s) >= 0; })
          : [];
      }
    } catch (e) {}
  }
  function saveDoneHighlight() {
    try {
      localStorage.setItem(DONE_HIGHLIGHT_KEY, JSON.stringify({ enabled: !!doneHighlight.enabled, labels: doneHighlight.labels.slice() }));
    } catch (e) {}
  }
  // [찾기] 빨간 펄스 링(drawSearchPulse)과 조사완료 넘버링 원이 공유하는 반지름 (페이지 단위)
  function jumpHighlightRadius(box, sc) {
    return Math.max(box.w, box.h) * 0.9 + 7 / (sc || 1);
  }
  function surveyChipButtons() {
    return textModal ? Array.prototype.slice.call(textModal.querySelectorAll('.preset-chip')) : [];
  }
  function applySurveyChipUi() {
    var on = !!(textSurveyDone && textSurveyDone.checked);
    if (textSurveyHint) textSurveyHint.hidden = !on;
    surveyChipButtons().forEach(function (b) {
      b.classList.toggle('on', on && doneHighlightDraft.indexOf(b.dataset.preset) >= 0);
    });
  }
  function toggleSurveyLabel(label) {
    var i = doneHighlightDraft.indexOf(label);
    if (i >= 0) doneHighlightDraft.splice(i, 1);
    else doneHighlightDraft.push(label);
    doneHighlightDraft.sort(function (a, b) { return ALL_TEXT_PRESETS.indexOf(a) - ALL_TEXT_PRESETS.indexOf(b); });
    applySurveyChipUi();
    vibrate(8);
  }
  // 작업일보에서 조사완료(wl-done) 판정된 세대의 일련번호 목록
  function surveyDoneSerials() {
    if (!wl) loadWorklog();
    var out = [];
    if (!wl || !Array.isArray(wl.cols)) return out;
    wl.cols.forEach(function (col, ci) {
      if (wlColStatus(ci, col) === 'done') {
        var s = String(col.serial || wlAutoSerial(ci) || '').trim();
        if (s && out.indexOf(s) < 0) out.push(s);
      }
    });
    return out;
  }
  function surveyDoneNumberAnns() {
    var serials = surveyDoneSerials();
    var out = [];
    if (!serials.length) return out;
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (!a || a.type !== 'number' || !a.text) continue;
      for (var j = 0; j < serials.length; j++) {
        if (numberSearchMatches(a, serials[j])) { out.push(a); break; }
      }
    }
    return out;
  }
  function surveyTextMatchesLabels(text, labels) {
    var t = String(text == null ? '' : text).toLowerCase();
    if (!t) return false;
    for (var i = 0; i < labels.length; i++) {
      var lb = String(labels[i] == null ? '' : labels[i]).toLowerCase();
      if (lb && t.indexOf(lb) >= 0) return true;
    }
    return false;
  }
  function surveyDoneTextAnns() {
    var labels = doneHighlight.enabled ? doneHighlight.labels : [];
    var out = [];
    if (!labels.length) return out;
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (!a || a.type !== 'text' || a.text == null) continue;
      if (surveyTextMatchesLabels(a.text, labels)) out.push(a);
    }
    return out;
  }
  function surveyOwnerNumberAnn(a) {
    var nums = surveyDoneNumberAnns();
    if (a && a.ownerNum != null && a.ownerNum !== '') {
      for (var i = 0; i < nums.length; i++) if (numberSearchMatches(nums[i], String(a.ownerNum))) return nums[i];
    }
    return nums.length ? nums[0] : null;
  }
  function surveyTextRingRadius(textAnn) {
    var sc = view.scale || 1;
    var ref = surveyOwnerNumberAnn(textAnn);
    var box = ref ? getNumberBox(ref) : measureText('HT-000', curNumberSize());
    return DONE_TEXT_RING_RATIO * jumpHighlightRadius(box, sc);
  }
  function drawDoneRing(ctx, cx, cy, r, sc) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = DONE_RING_FILL;
    ctx.fill();
    // 흰 테두리 → 빨간 원 (복잡한 CAD 선 위에서도 또렷하게)
    ctx.lineWidth = 5.2 / sc;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();
    ctx.lineWidth = 3.2 / sc;
    ctx.strokeStyle = DONE_RING_COLOR;
    ctx.stroke();
  }
  function drawSurveyDoneRings(ctx) {
    if (!doneHighlight.enabled) return;
    var sc = view.scale || 1;
    var nums = surveyDoneNumberAnns().filter(function (a) { return a.page === pageNum; });
    var texts = surveyDoneTextAnns().filter(function (a) { return a.page === pageNum; });
    if (!nums.length && !texts.length) return;
    ctx.save();
    for (var i = 0; i < nums.length; i++) {
      var a = nums[i];
      drawDoneRing(ctx, a.x, a.y, jumpHighlightRadius(getNumberBox(a), sc), sc);
      surveyRingDraws++;
    }
    for (var j = 0; j < texts.length; j++) {
      var t = texts[j];
      drawDoneRing(ctx, t.x, t.y, surveyTextRingRadius(t), sc);
      surveyRingDraws++;
    }
    ctx.restore();
  }
  function surveyDoneOverlayInfo() {
    var sc = view.scale || 1;
    // 꺼져 있으면 화면에 그리는 원이 없다 → 원 목록도 빈 배열
    var nums = doneHighlight.enabled ? surveyDoneNumberAnns() : [];
    var texts = doneHighlight.enabled ? surveyDoneTextAnns() : [];
    var onPage = function (a) { return a.page === pageNum; };
    return {
      enabled: !!doneHighlight.enabled,
      labels: doneHighlight.labels.slice(),
      page: pageNum,
      doneSerials: surveyDoneSerials(),
      numberCircles: nums.filter(onPage).map(function (a) {
        var r = jumpHighlightRadius(getNumberBox(a), sc);
        return { uid: a.uid, text: a.text, page: a.page, x: a.x, y: a.y, r: r, rCss: r * sc };
      }),
      textCircles: texts.filter(onPage).map(function (a) {
        var r = surveyTextRingRadius(a);
        return { uid: a.uid, text: a.text, ownerNum: a.ownerNum != null ? a.ownerNum : null, page: a.page,
          x: a.x, y: a.y, r: r, rCss: r * sc };
      }),
      totalNumbers: nums.length,
      totalTexts: texts.length,
      draws: surveyRingDraws
    };
  }
  if (textSurveyDone) textSurveyDone.addEventListener('change', applySurveyChipUi);
  function closeTextModal() {
    markModalClosed(textModal);
    pendingText = null;
    try { textInput.blur(); } catch (e) {}
  }
  function addTextAnn(text, bg) {
    if (!pendingText) return;
    pushHistory();
    annotations.push({
      type: 'text', uid: uid(), page: pageNum, x: pendingText.x, y: pendingText.y,
      text: text, size: curTextSize(), bg: !!bg, color: TEXT_STYLE.color,
      ownerNum: numbering.lastPlaced != null ? numbering.lastPlaced : null   // v9: 이 글자가 속한 세대 넘버링
    });
    // 글자 중앙 중심 좌표 그대로 저장 (x, y)
    commit();
    vibrate(10);
    closeTextModal();
  }
  function placeTextFromChip(label) {
    if (textModal.hidden || !pendingText) return;
    var text = label;
    if (label === '부속' && numbering.lastPlaced != null) text = String(numbering.lastPlaced) + '부속';
    addTextAnn(text, textBg.checked);
  }
  // v22: 글자 버튼에서 먼저 고른 대기 글자 — 도면을 탭하면 바로 배치
  function updateTextBadge() {
    if (!textBadge) return;
    if (!pendingTextChoice) { textBadge.hidden = true; textBadge.textContent = ''; textBadge.title = ''; return; }
    var t = pendingTextChoice.text;
    textBadge.textContent = t.length > 6 ? t.slice(0, 5) + '…' : t;
    textBadge.title = t;
    textBadge.hidden = false;
  }
  function setPendingTextChoice(text, bg) {
    text = String(text == null ? '' : text).trim();
    if (!text) return false;
    pendingTextChoice = { text: text, bg: !!bg };
    updateTextBadge();
    closeTextModal();
    toast('"' + text + '" — 도면을 탭해 배치하세요');
    vibrate(10);
    return true;
  }
  function placePendingTextAt(p) {
    if (!pendingTextChoice) return;
    pushHistory();
    annotations.push({
      type: 'text', uid: uid(), page: pageNum, x: p.x, y: p.y,
      text: pendingTextChoice.text, size: curTextSize(), bg: !!pendingTextChoice.bg, color: TEXT_STYLE.color,
      ownerNum: numbering.lastPlaced != null ? numbering.lastPlaced : null
    });
    commit();
    vibrate(10);
  }
  textCancel.addEventListener('click', function () { closeTextModal(); });
  textOk.addEventListener('click', function () {
    if (!modalClickAllowed(textModal)) return;
    var doneOn = !!(textSurveyDone && textSurveyDone.checked);
    // v27: 조사완료가 켜져 있거나, 직전에 켜져 있다가 해제된 경우 → 글자 입력칸이 비어 있어도 즉시 적용·닫기
    if (doneOn || doneHighlight.enabled) {
      doneHighlight.enabled = doneOn;
      doneHighlight.labels = doneHighlightDraft.slice();
      saveDoneHighlight();
      if (doneOn) { pendingTextChoice = null; updateTextBadge(); }   // 조사완료 모드에서는 대기 글자를 비운다 (도면 탭 실수 배치 방지)
      closeTextModal();
      draw();
      vibrate(8);
      return;
    }
    var t = textInput.value.trim();
    if (!t) {
      if (pendingText) closeTextModal();
      else toast('글자를 입력하거나 버튼을 고르세요');
      return;
    }
    if (pendingText) addTextAnn(t, textBg.checked);
    else setPendingTextChoice(t, textBg.checked);
  });
  textInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); textOk.click(); }
  });
  textModal.addEventListener('click', function (e) {
    if (e.target === textModal && modalClickAllowed(textModal)) closeTextModal();
  });

  // ── 안내 모달 ──────────────────────────────────────────────────────────
  var infoConfirm = null;
  function showInfo(title, body, onOk) {
    clearPointers();
    infoTitle.textContent = title;
    infoBody.textContent = body;
    infoOk.hidden = !onOk;
    infoConfirm = onOk || null;
    markModalOpen(infoModal);
  }
  infoOk.addEventListener('click', function () {
    if (!modalClickAllowed(infoModal)) return;
    var cb = infoConfirm; markModalClosed(infoModal); infoConfirm = null;
    if (cb) cb();
  });
  infoCancel.addEventListener('click', function () { markModalClosed(infoModal); infoConfirm = null; });
  infoModal.addEventListener('click', function (e) {
    if (e.target === infoModal && modalClickAllowed(infoModal)) { markModalClosed(infoModal); infoConfirm = null; }
  });

  // ── 저장 선택 모달 ─────────────────────────────────────────────────────
  saveBtn.addEventListener('click', function () {
    if (!hasDoc()) return;
    clearPointers();
    syncSaveModalMode();
    markModalOpen(saveModal);
  });
  saveCancel.addEventListener('click', function () { markModalClosed(saveModal); });
  saveModal.addEventListener('click', function (e) {
    if (e.target === saveModal && modalClickAllowed(saveModal)) markModalClosed(saveModal);
  });
  savePdfBtn.addEventListener('click', function () {
    if (!modalClickAllowed(saveModal)) return;
    markModalClosed(saveModal);
    exportPdf();
  });
  saveAllBtn.addEventListener('click', function () {
    if (!modalClickAllowed(saveModal)) return;
    markModalClosed(saveModal);
    exportAllAndAskBackup();
  });
  // ── v25: 구글 드라이브 백업 · 복원 백업 JSON ──────────────────────────────
  var DRIVE_BACKUP_URL_KEY = 'pdfmark:driveBackupUrl:v1';
  var DRIVE_BACKUP_URL_DEFAULT = 'https://script.google.com/macros/s/AKfycbwSPlfUjxxNDpIutlDxNp8H4kw16om6GQ566PZMvUolB3_wrYGcRH1YJB1e3jm6wy69/exec';
  var pendingDrivePayload = null;
  function getDriveBackupUrl() {
    try {
      var v = localStorage.getItem(DRIVE_BACKUP_URL_KEY);
      if (v !== null) return String(v).trim();
    } catch (e) {}
    return DRIVE_BACKUP_URL_DEFAULT;
  }
  function setDriveBackupUrl(url) {
    try { localStorage.setItem(DRIVE_BACKUP_URL_KEY, String(url == null ? '' : url).trim()); } catch (e) {}
  }
  function openDriveBackupConfirm(payload) {
    pendingDrivePayload = payload;
    if (driveBackupMsg) driveBackupMsg.textContent = payload.files.length + '개 파일을 드라이브에 올려요 (폰에도 저장됨)';
    markModalOpen(driveBackupModal);
  }
  function declineDriveBackup() {
    pendingDrivePayload = null;
    if (driveBackupModal && !driveBackupModal.hidden) markModalClosed(driveBackupModal);
  }
  function runDriveBackup() {
    var payload = pendingDrivePayload;
    if (!payload) return;
    pendingDrivePayload = null;
    markModalClosed(driveBackupModal);
    var url = getDriveBackupUrl();
    if (!url) { toast('드라이브 백업 주소가 비어 있어요 (작업일보 → 설정)'); return; }
    if (navigator.onLine === false) {
      toast('오프라인 상태라 드라이브 백업을 할 수 없어요 (폰에는 저장됨)');
      return;
    }
    setBusy(true, '드라이브 백업 중…');
    var done = false;
    function finish(msg) {
      if (done) return; done = true;
      setBusy(false);
      toast(msg);
    }
    try {
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      }).then(function (res) {
        if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : '?'));
        return res.text();
      }).then(function (txt) {
        var data = null;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        if (data && data.ok) {
          var cnt = (typeof data.count === 'number') ? data.count : payload.files.length;
          finish('구글 드라이브 백업 완료 (' + cnt + '개 파일)');
        } else {
          finish('드라이브 백업에 실패했어요' + (data && data.error ? ': ' + data.error : ''));
        }
      }).catch(function (err) {
        console.warn('드라이브 백업 실패', err);
        finish('드라이브 백업에 실패했어요 — 인터넷 연결을 확인해 주세요');
      });
    } catch (err) {
      console.warn('드라이브 백업 실패', err);
      finish('드라이브 백업에 실패했어요 — 인터넷 연결을 확인해 주세요');
    }
  }
  if (driveBackupNo) driveBackupNo.addEventListener('click', function () { if (!modalClickAllowed(driveBackupModal)) return; declineDriveBackup(); });
  if (driveBackupYes) driveBackupYes.addEventListener('click', function () { if (!modalClickAllowed(driveBackupModal)) return; runDriveBackup(); });
  if (driveBackupModal) driveBackupModal.addEventListener('click', function (e) { if (e.target === driveBackupModal && modalClickAllowed(driveBackupModal)) declineDriveBackup(); });

  // v25: 백업 파일 복원 확인 · 적용
  var pendingRestore = null;
  function restoreBackupCounts(data) {
    var n = Array.isArray(data && data.annotations) ? data.annotations.length : 0;
    var m = 0;
    if (data && data.worklog && Array.isArray(data.worklog.cols)) m = data.worklog.cols.length;
    return { n: n, m: m };
  }
  function openRestoreConfirm(data) {
    pendingRestore = data;
    var c = restoreBackupCounts(data);
    if (restoreConfirmMsg) restoreConfirmMsg.textContent = '현재 작업 내용을 백업 파일로 덮어쓸까요? (마킹 ' + c.n + '개 · 작업일보 열 ' + c.m + '개)';
    if (restoreWarnMsg) {
      var bn = data && data.pdfName ? String(data.pdfName) : '';
      if (bn && pdfName && bn !== pdfName) {
        restoreWarnMsg.textContent = '백업 파일의 도면(' + bn + ')이 지금 연 도면(' + pdfName + ')과 달라요';
        restoreWarnMsg.hidden = false;
      } else {
        restoreWarnMsg.textContent = '';
        restoreWarnMsg.hidden = true;
      }
    }
    markModalOpen(restoreConfirmModal);
  }
  function cancelRestoreConfirm() {
    pendingRestore = null;
    if (restoreConfirmModal && !restoreConfirmModal.hidden) markModalClosed(restoreConfirmModal);
  }
  function applyBackupRestore(data) {
    pendingRestore = null;
    if (restoreConfirmModal && !restoreConfirmModal.hidden) markModalClosed(restoreConfirmModal);
    if (wlSettingsModal && !wlSettingsModal.hidden) markModalClosed(wlSettingsModal);
    // 마킹
    annotations = Array.isArray(data.annotations) ? JSON.parse(JSON.stringify(data.annotations)) : [];
    normalizeAnnotations();
    history = []; redoStack = [];
    draftPoly = null; activeDraw = null; single = null; rotating = null; vertexEdit = null;
    cancelLongPress(); updateRotateHint(); updatePolyBar(); updateVertexBar();
    // 번호 설정
    if (data.numberCfg && typeof data.numberCfg === 'object') {
      numberCfg.enabled = !!data.numberCfg.enabled;
      numberCfg.prefix = data.numberCfg.prefix != null ? String(data.numberCfg.prefix) : '';
      numberCfg.padDigits = (parseInt(data.numberCfg.padDigits, 10) === 4) ? 4 : 3;
      saveNumberCfg();
    }
    // 자동/수동
    if (data.autoFillMode === 'manual' || data.autoFillMode === 'auto') {
      autoFillMode = data.autoFillMode;
      try { localStorage.setItem(AUTO_FILL_KEY, autoFillMode); } catch (e) {}
    }
    applyAutoFillUi();
    // 사진 장수
    if (data.photoCounts && typeof data.photoCounts === 'object' && !Array.isArray(data.photoCounts)) {
      photoCounts = JSON.parse(JSON.stringify(data.photoCounts));
      savePhotoCounts();
      updatePhotoModal();
    }
    // 작업자 (v26) — 백업에 없으면(구버전 .json) 현재 값 유지
    if (typeof data.workerName === 'string') {
      setWorkerName(data.workerName);
      if (wlSetWorker) wlSetWorker.value = workerName;
    }
    // 작업일보
    if (data.worklog && typeof data.worklog === 'object') {
      wl = null;
      loadWorklog(JSON.stringify(data.worklog));
      saveWorklog();
    }
    // 마지막으로 찍은 번호 복원
    var lastNum = null;
    for (var i = annotations.length - 1; i >= 0; i--) {
      if (annotations[i] && annotations[i].type === 'number' && annotations[i].text != null) { lastNum = String(annotations[i].text); break; }
    }
    numbering.lastPlaced = lastNum;
    // 페이지
    var targetPage = (typeof data.page === 'number' && data.page >= 1) ? Math.floor(data.page) : pageNum;
    if (pdfJsDoc && targetPage !== pageNum && targetPage >= 1 && targetPage <= numPages) {
      pageNum = targetPage;
      pageSelect.value = String(pageNum);
      loadPage(pageNum).then(function () { draw(); sharpenNow(); });
    }
    updateNumberBadge();
    updateUndoBtn();
    writeAutosave();
    draw();
    if (worklogOpen) renderWorklog();
    updateFindBtn();
    toast('백업 복원 완료');
  }
  if (restoreCancel) restoreCancel.addEventListener('click', function () { if (!modalClickAllowed(restoreConfirmModal)) return; cancelRestoreConfirm(); });
  if (restoreOk) restoreOk.addEventListener('click', function () {
    if (!modalClickAllowed(restoreConfirmModal)) return;
    var d = pendingRestore;
    if (!d) { cancelRestoreConfirm(); return; }
    applyBackupRestore(d);
  });
  if (restoreConfirmModal) restoreConfirmModal.addEventListener('click', function (e) { if (e.target === restoreConfirmModal && modalClickAllowed(restoreConfirmModal)) cancelRestoreConfirm(); });

  // ── 사진 촬영 (v11: 4:3 가로 고정 뷰파인더 · 미리보기=저장 1:1 WYSIWYG 크롭 · ImageCapture 고화질 · 핀치줌/0.5x·1x 렌즈) ──
  var PHOTO_COUNTS_KEY = 'pdfmark:photoCounts:v1';
  var PHOTO_ASPECT = 4 / 3;
  var PHOTO_ZOOM_DIGITAL_MAX = 4.0;
  var PHOTO_ZOOM_HW_MIN_INTERVAL = 80;
  var photoCounts = {};
  var photoStream = null;
  var photoStarting = false;
  var photoShotBusy = false;
  var photoCloseAfterShot = false;   // v18: 저장 중 닫기 → 저장이 끝나면 카메라 정지
  var photoFlashTimer = null;        // v18: 셔터 플래시 클래스 정리(애니메이션 종료·숨김 대비)
  var photoZoom = 1;
  var photoZoomMode = 'digital';    // 'hardware' | 'digital'
  var photoZoomHw = null;           // {min, max, step}
  var photoHwTimer = null;
  var photoHwLast = 0;
  var photoPointers = {};           // pointerId -> {x, y} (뷰파인더 위 손가락)
  var photoPinch = null;            // {id1, id2, dist, zoom}
  var photoLensList = [];           // 후면 videoinput 장치들
  var photoLensWide = null;         // 0.5x 초광각 장치
  var photoLensMain = null;         // 1x 기본 장치
  var photoLensActive = '1';        // '1' | '0.5'
  var photoLensRequest = null;      // 다음 startPhotoCamera에서 요청할 deviceId
  var PHOTO_ZOOM_PRESETS = [1, 2, 3];   // v20: 원탭 배율 버튼 1x/2x/3x(디지털·하드웨어 공통)
  var PHOTO_ZOOM_PRESET_TOL = 0.08;     // v20: 핀치로 멀쩡히 1/2/3 근처에 오면 해당 버튼을 활성으로 본다
  var photoPendingZoom = null;          // v20: 0.5x → 1x/2x/3x 전환처럼 새 스트림이 준비된 뒤 적용할 배율
  var photoLastCapture = null;
  function loadPhotoCounts() {
    try {
      var raw = localStorage.getItem(PHOTO_COUNTS_KEY);
      if (raw) { var d = JSON.parse(raw); if (d && typeof d === 'object' && !Array.isArray(d)) photoCounts = d; }
    } catch (e) { photoCounts = {}; }
  }
  function savePhotoCounts() {
    try { localStorage.setItem(PHOTO_COUNTS_KEY, JSON.stringify(photoCounts)); } catch (e) {}
  }
  function photoCurHouse() {
    var v = photoHouseInput ? String(photoHouseInput.value || '').trim() : '';
    return v;
  }
  function photoSafeHouse(h) {
    return String(h || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_') || '미지정';
  }
  function updatePhotoModal() {
    if (!photoHouseInput) return;
    // v18: 닫힌 뒤 저장이 끝났을 때는 숨은 모달 DOM을 건드리지 않는다 (장수는 저장되고 다음에 열 때 표시)
    if (photoModal && photoModal.hidden) return;
    var h = photoCurHouse() || '미지정';
    var c = photoCounts[h] || { A: 0, B: 0 };
    if (photoACount) photoACount.textContent = c.A > 0 ? (' (' + c.A + '장)') : '';
    if (photoBCount) photoBCount.textContent = c.B > 0 ? (' (' + c.B + '장)') : '';
  }
  function triggerPhotoFlash() {
    // v18: 셔터 흰색 플래시 — 같은 자리 연타에도 매번 처음부터 다시 깜빡이게 reflow 후 클래스 재부여
    if (!photoFlash) return;
    try {
      photoFlash.classList.remove('on');
      void photoFlash.offsetWidth;
      photoFlash.classList.add('on');
      if (photoFlashTimer) { clearTimeout(photoFlashTimer); photoFlashTimer = null; }
      // 모달이 곧 닫혀 animationend 가 오지 않아도 220ms 뒤에는 반드시 지운다
      photoFlashTimer = setTimeout(function () {
        photoFlashTimer = null;
        try { photoFlash.classList.remove('on'); } catch (e) {}
      }, 220);
    } catch (e) {}
  }
  function setPhotoCamMsg(msg) {
    if (!photoCamMsg) return;
    if (msg) { photoCamMsg.textContent = msg; photoCamMsg.hidden = false; }
    else { photoCamMsg.hidden = true; photoCamMsg.textContent = ''; }
  }
  function photoVideoTrack() {
    if (!photoStream || !photoStream.getVideoTracks) return null;
    var ts = photoStream.getVideoTracks();
    return (ts && ts.length) ? ts[0] : null;
  }
  function photoZoomLimits() {
    if (photoZoomMode === 'hardware' && photoZoomHw) return { min: photoZoomHw.min, max: photoZoomHw.max };
    return { min: 1, max: PHOTO_ZOOM_DIGITAL_MAX };
  }
  function photoZoomBadgeText() {
    // v20: 초광각(0.5x 렌즈) 위에서는 실효 배율을 보여준다 — 0.5x 렌즈 · 줌 1.0 = '0.5x'
    if (photoLensActive === '0.5') return (photoZoom * 0.5).toFixed(1) + 'x';
    return photoZoom.toFixed(1) + 'x';
  }
  function photoActivePreset() {
    // v20: 현재 배율에 해당하는 버튼 값 ('0.5' | '1' | '2' | '3' | '')
    if (photoLensActive === '0.5') return Math.abs(photoZoom - 1) <= 0.0001 ? '0.5' : '';
    for (var i = 0; i < PHOTO_ZOOM_PRESETS.length; i++) {
      if (Math.abs(photoZoom - PHOTO_ZOOM_PRESETS[i]) <= PHOTO_ZOOM_PRESET_TOL) return String(PHOTO_ZOOM_PRESETS[i]);
    }
    return '';
  }
  function updatePhotoZoomUI() {
    if (photoZoomBadge) photoZoomBadge.textContent = photoZoomBadgeText();
    if (photoLensToggle) {
      // v20: 후면 카메라가 있으면 항상 표시(1x/2x/3x), 0.5x 버튼만 초광각이 있을 때 보인다
      photoLensToggle.hidden = !(photoLensMain && photoLensMain.deviceId);
      var hasWide = !!(photoLensWide && photoLensMain && photoLensWide.deviceId);
      if (photoLens05) photoLens05.hidden = !hasWide;
      var act = photoActivePreset();
      if (photoLens05) photoLens05.classList.toggle('on', act === '0.5');
      if (photoLens1) photoLens1.classList.toggle('on', act === '1');
      if (photoLens2) photoLens2.classList.toggle('on', act === '2');
      if (photoLens3) photoLens3.classList.toggle('on', act === '3');
    }
  }
  function applyPhotoHwZoom(val) {
    var tr = photoVideoTrack();
    if (!tr || !tr.applyConstraints) return;
    try {
      var pr = tr.applyConstraints({ advanced: [{ zoom: val }] });
      if (pr && pr.catch) pr.catch(function () {});
    } catch (e) {}
  }
  function setPhotoZoom(z) {
    var lim = photoZoomLimits();
    z = clamp(z, lim.min, lim.max);
    photoZoom = Math.round(z * 100) / 100;
    if (photoZoomMode === 'hardware') {
      if (photoVideo) photoVideo.style.transform = '';
      var now = performance.now();
      if (photoHwTimer) { clearTimeout(photoHwTimer); photoHwTimer = null; }
      if (now - photoHwLast >= PHOTO_ZOOM_HW_MIN_INTERVAL) {
        photoHwLast = now;
        applyPhotoHwZoom(photoZoom);
      } else {
        photoHwTimer = setTimeout(function () {
          photoHwTimer = null; photoHwLast = performance.now();
          applyPhotoHwZoom(photoZoom);
        }, PHOTO_ZOOM_HW_MIN_INTERVAL - (now - photoHwLast));
      }
    } else if (photoVideo) {
      // 디지털 줌: 미리보기는 CSS scale, 저장 사진은 같은 배율의 중앙 크롭(computePhotoCrop)
      photoVideo.style.transform = photoZoom > 1.0001 ? 'scale(' + photoZoom + ')' : '';
    }
    updatePhotoZoomUI();
  }
  function resetPhotoZoom() {
    if (photoHwTimer) { clearTimeout(photoHwTimer); photoHwTimer = null; }
    photoHwLast = 0;
    photoZoom = 1;
    photoZoomMode = 'digital';
    photoZoomHw = null;
    photoPointers = {};
    photoPinch = null;
    if (photoVideo) { try { photoVideo.style.transform = ''; } catch (e) {} }
    updatePhotoZoomUI();
  }
  function detectPhotoZoomSupport() {
    var tr = photoVideoTrack();
    var caps = null;
    try { caps = tr && tr.getCapabilities ? tr.getCapabilities() : null; } catch (e) { caps = null; }
    if (caps && caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
      photoZoomMode = 'hardware';
      photoZoomHw = {
        min: (typeof caps.zoom.min === 'number') ? caps.zoom.min : 1,
        max: caps.zoom.max,
        step: (typeof caps.zoom.step === 'number' && caps.zoom.step > 0) ? caps.zoom.step : 0.1
      };
    } else {
      photoZoomMode = 'digital';
      photoZoomHw = null;
    }
  }
  function refreshPhotoLenses() {
    photoLensList = []; photoLensWide = null; photoLensMain = null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) { updatePhotoZoomUI(); return; }
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      if (photoModal.hidden) return;
      var vids = (list || []).filter(function (d) { return d && d.kind === 'videoinput'; });
      // 전면 카메라(front/user/selfie)는 제외 — 후면 카메라만
      var rear = vids.filter(function (d) { return !/front|user|selfie|전면/i.test(String(d.label || '')); });
      if (rear.length < 2) {
        photoLensList = rear;
        photoLensWide = null;
        photoLensMain = rear[0] || null;
      } else {
        var wide = null;
        for (var i = 0; i < rear.length; i++) {
          if (/wide|ultra|0\.5|0\.6/i.test(String(rear[i].label || ''))) { wide = rear[i]; break; }
        }
        if (!wide) wide = rear[1];
        var main = null;
        for (var j = 0; j < rear.length; j++) { if (rear[j] !== wide) { main = rear[j]; break; } }
        photoLensList = rear.slice();
        photoLensWide = wide;
        photoLensMain = main;
      }
      var sid = '';
      try { var tr = photoVideoTrack(); var st = tr && tr.getSettings ? tr.getSettings() : null; sid = (st && st.deviceId) ? st.deviceId : ''; } catch (e) {}
      if (photoLensWide && photoLensMain) {
        if (photoLensRequest && photoLensWide.deviceId && photoLensRequest === photoLensWide.deviceId) photoLensActive = '0.5';
        else if (photoLensRequest && photoLensMain.deviceId && photoLensRequest === photoLensMain.deviceId) photoLensActive = '1';
        else if (sid && photoLensWide.deviceId && sid === photoLensWide.deviceId) photoLensActive = '0.5';
        else photoLensActive = '1';
      } else photoLensActive = '1';
      updatePhotoZoomUI();
    }).catch(function () { updatePhotoZoomUI(); });
  }
  function switchPhotoLens(kind) {
    var target = kind === '0.5' ? photoLensWide : photoLensMain;
    if (!target || !target.deviceId) return;
    if (photoLensActive === kind && photoStream) return;
    photoLensRequest = target.deviceId;
    photoLensActive = kind;
    if (kind === '0.5') photoPendingZoom = null;
    updatePhotoZoomUI();
    startPhotoCamera();   // 기존 트랙은 stopPhotoCamera에서 먼저 정지
  }
  // v20: 원탭 배율 버튼 [0.5x | 1x | 2x | 3x]
  function tapPhotoZoomPreset(kind) {
    if (!photoModal || photoModal.hidden) return;
    if (kind === '0.5') {
      if (!photoLensWide || !photoLensWide.deviceId) return;
      photoPendingZoom = null;
      if (photoLensActive !== '0.5' || !photoStream) {
        photoLensRequest = photoLensWide.deviceId;
        photoLensActive = '0.5';
        updatePhotoZoomUI();
        startPhotoCamera();   // attach → setPhotoZoom(1) → 배지 '0.5x'
      } else {
        setPhotoZoom(1);      // 이미 초광각 → 배율만 0.5x(렌즈 1.0)로
      }
      return;
    }
    var z = parseFloat(kind);
    if (!(z > 0)) return;
    if (photoLensActive === '0.5') {
      // 초광각에 있으면 메인 렌즈로 먼저 돌아가고, 새 스트림이 붙을 때 요청 배율을 적용한다
      if (!photoLensMain || !photoLensMain.deviceId) return;
      photoPendingZoom = z;
      photoLensRequest = photoLensMain.deviceId;
      photoLensActive = '1';
      updatePhotoZoomUI();
      startPhotoCamera();
      return;
    }
    if (!photoStream) return;
    photoPendingZoom = null;
    setPhotoZoom(z);
  }
  function stopPhotoCamera() {
    photoStarting = false;
    if (photoVideo) {
      try { photoVideo.pause(); } catch (e) {}
      try { photoVideo.srcObject = null; } catch (e) {}
    }
    if (photoStream) {
      try {
        var tracks = photoStream.getTracks ? photoStream.getTracks() : [];
        for (var i = 0; i < tracks.length; i++) { try { tracks[i].stop(); } catch (e) {} }
      } catch (e) {}
      photoStream = null;
    }
    resetPhotoZoom();
  }
  function photoConstraintsFor(deviceId) {
    // v16: 미리보기(getUserMedia) 화각을 저장 사진(ImageCapture 4:3 센서)과 1:1 맞춘다
    //      — 1순위 hi 는 4:3(1920x1440, aspectRatio ideal 4/3), 거부되면 크기/비율 없는 lo 로 재시도
    if (deviceId) {
      return {
        hi: { video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } }, audio: false },
        lo: { video: { deviceId: { exact: deviceId } }, audio: false }
      };
    }
    return {
      hi: { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 }, aspectRatio: { ideal: 4 / 3 } }, audio: false },
      lo: { video: { facingMode: { ideal: 'environment' } }, audio: false }
    };
  }
  function startPhotoCamera() {
    stopPhotoCamera();
    setPhotoCamMsg('카메라 준비 중…');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPhotoCamMsg('이 브라우저에서는 카메라를 열 수 없어요. 크롬에서 https 주소로 열어 주세요.');
      return;
    }
    var reqId = photoLensRequest;
    var cons = photoConstraintsFor(reqId);
    photoStarting = true;
    function attach(stream) {
      if (photoModal.hidden) {
        try { stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} }); } catch (e) {}
        photoStarting = false;
        return;
      }
      photoStream = stream;
      photoStarting = false;
      if (photoVideo) {
        photoVideo.srcObject = stream;
        try { var pr = photoVideo.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
      }
      setPhotoCamMsg('');
      detectPhotoZoomSupport();
      var pz = photoPendingZoom; photoPendingZoom = null;
      setPhotoZoom(pz || 1);
      refreshPhotoLenses();
    }
    function fail(err) {
      photoStarting = false;
      photoPendingZoom = null;
      if (photoModal.hidden) return;
      var name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') setPhotoCamMsg('카메라 권한이 꺼져 있어요. 주소창의 사이트 설정에서 카메라를 허용해 주세요.');
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') setPhotoCamMsg('카메라를 찾을 수 없어요.');
      else if (name === 'NotReadableError') setPhotoCamMsg('다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 열어 주세요.');
      else setPhotoCamMsg('카메라를 열 수 없어요. (' + (name || '오류') + ')');
    }
    // 고해상도 → 기본 해상도 → (렌즈 지정 실패 시) 기본 후면 카메라 순으로 시도
    navigator.mediaDevices.getUserMedia(cons.hi).then(attach, function () {
      if (photoModal.hidden) { photoStarting = false; return; }
      navigator.mediaDevices.getUserMedia(cons.lo).then(attach, function (e2) {
        if (photoModal.hidden) { photoStarting = false; return; }
        if (reqId) {
          photoLensRequest = null;
          photoLensActive = '1';
          navigator.mediaDevices.getUserMedia(photoConstraintsFor(null).lo).then(attach, fail);
        } else fail(e2);
      });
    }).catch(function (e) { fail(e); });
  }
  function photoFrameReady() {
    return !!(photoStream && photoVideo && photoVideo.videoWidth > 0 && photoVideo.videoHeight > 0 &&
      photoVideo.readyState >= 2 && !photoVideo.paused);
  }
  // ── v16: 미리보기 스트림이 사진보다 넓은 비율(예: 16:9 스트림 + 4:3 센서 사진)이면
  //    화면(4:3 cover 뷰파인더)에 보이는 좁은 화각에 맞춰 사진을 중앙 추가 크롭할 배율을 돌려준다.
  //    사진 4000x3000(4:3) + 16:9 스트림 → 1.333/1.778 = 0.75 (3000x2250 중앙 크롭)
  //    사진도 미리보기도 4:3 이면 1 (추가 축소 없음, 센서 4:3 전체 화각 저장)
  function photoPreviewMatchScale(photoW, photoH, videoW, videoH) {
    if (!(photoW > 0 && photoH > 0 && videoW > 0 && videoH > 0)) return 1;
    var pr = photoW / photoH, vr = videoW / videoH;
    if (vr > pr + 0.1) return pr / vr;
    return 1;
  }
  // ── v11: 정확한 4:3 가로 중앙 크롭(미리보기 object-fit: cover와 1:1) + 디지털 줌 배율 ──
  //    v16: fovScale(≤1) 은 미리보기 화각 일치용 추가 중앙 크롭 배율(생략 시 1 = 기존과 동일)
  function computePhotoCrop(srcW, srcH, zoom, fovScale) {
    var sw, sh;
    if (srcW / srcH > PHOTO_ASPECT) { sh = srcH; sw = sh * PHOTO_ASPECT; }
    else { sw = srcW; sh = sw / PHOTO_ASPECT; }
    var z = Math.max(1, zoom || 1);
    var fs = (typeof fovScale === 'number' && fovScale > 0 && fovScale < 1) ? fovScale : 1;
    sw = sw / z * fs; sh = sh / z * fs;
    var sx = Math.max(0, (srcW - sw) / 2);
    var sy = Math.max(0, (srcH - sh) / 2);
    return { sx: sx, sy: sy, sw: sw, sh: sh };
  }
  function photoOutputSize(cropW) {
    // 4의 배수로 맞춰 w:h가 정확히 4:3 정수가 되게 한다 (찌그러짐 0)
    var outW = Math.max(4, Math.round(cropW / 4) * 4);
    var outH = Math.round(outW * 3 / 4);
    return { w: outW, h: outH };
  }
  function photoDigitZoom() { return photoZoomMode === 'hardware' ? 1 : Math.max(1, photoZoom); }
  function decodePhotoImg(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { try { URL.revokeObjectURL(url); } catch (e) {} resolve(img); };
      img.onerror = function (e) { try { URL.revokeObjectURL(url); } catch (e2) {} reject(e); };
      img.src = url;
    });
  }
  function decodePhotoBlob(blob) {
    return new Promise(function (resolve, reject) {
      if (window.createImageBitmap) {
        try {
          createImageBitmap(blob).then(resolve, function () { decodePhotoImg(blob).then(resolve, reject); });
          return;
        } catch (e) {}
      }
      decodePhotoImg(blob).then(resolve, reject);
    });
  }
  function photoCapMaxSettings(caps) {
    // v18: ImageCapture.getPhotoCapabilities() 의 최대 사진 해상도 → takePhoto(photoSettings)
    if (!caps) return null;
    var w = caps.imageWidth && caps.imageWidth.max;
    var h = caps.imageHeight && caps.imageHeight.max;
    if (typeof w === 'number' && w > 0 && typeof h === 'number' && h > 0) return { imageWidth: w, imageHeight: h };
    return null;
  }
  function photoGetCapsSafe(ic, timeoutMs) {
    // v18: getPhotoCapabilities() 는 짧은 타임아웃 + try/catch — 미지원·무응답 기기에서 멈추지 않는다
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs || 500);
      function fin(c) { if (done) return; done = true; clearTimeout(timer); resolve(c || null); }
      try {
        if (!ic || typeof ic.getPhotoCapabilities !== 'function') { fin(null); return; }
        Promise.resolve(ic.getPhotoCapabilities()).then(fin, function () { fin(null); });
      } catch (e) { fin(null); }
    });
  }
  function snapPhotoFrameBlob() {
    // returns Promise<{blob, path:'imagecapture'|'video', srcW, srcH, outW, outH, zoom, hwZoom, icMode, icSettings}>
    return new Promise(function (resolve) {
      var settled = false;
      function finish(res) { if (!settled) { settled = true; resolve(res); } }
      function renderFrom(src, srcW, srcH, path, icMode, icSettings) {
        try {
          var dz = photoDigitZoom();
          // v16: takePhoto() 사진이 미리보기 스트림보다 좁은 화각이면(16:9 미리보기 + 4:3 사진)
          //      화면에 보인 영역과 같게 중앙 추가 크롭. video 프레임 대체 경로는 이미 화면 그 자체라 불필요.
          var vw = photoVideo ? photoVideo.videoWidth : 0, vh = photoVideo ? photoVideo.videoHeight : 0;
          var fovScale = (path === 'imagecapture') ? photoPreviewMatchScale(srcW, srcH, vw, vh) : 1;
          var crop = computePhotoCrop(srcW, srcH, dz, fovScale);
          var out = photoOutputSize(crop.sw);
          var cv = document.createElement('canvas');
          cv.width = out.w; cv.height = out.h;
          var c = cv.getContext('2d');
          c.fillStyle = '#ffffff'; c.fillRect(0, 0, out.w, out.h);
          c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
          c.drawImage(src, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, out.w, out.h);
          cv.toBlob(function (b) {
            if (!b) { finish(null); return; }
            finish({ blob: b, path: path, srcW: srcW, srcH: srcH, outW: out.w, outH: out.h, zoom: dz,
              fovScale: fovScale, videoW: vw, videoH: vh,
              icMode: icMode || (path === 'imagecapture' ? 'plain' : 'video'), icSettings: icSettings || null,
              hwZoom: photoZoomMode === 'hardware' ? photoZoom : null });
          }, 'image/jpeg', 0.98);
        } catch (e) { finish(null); }
      }
      function fallbackVideo() {
        if (settled) return;
        if (!photoFrameReady()) { finish(null); return; }
        renderFrom(photoVideo, photoVideo.videoWidth, photoVideo.videoHeight, 'video');
      }
      var track = photoVideoTrack();
      if (typeof window.ImageCapture === 'function' && track && track.readyState === 'live') {
        var icDone = false;
        var icTimer = setTimeout(function () {
          if (!icDone) { icDone = true; fallbackVideo(); }
        }, 6000);
        var ic = null;
        try { ic = new window.ImageCapture(track); } catch (e) { ic = null; }
        var failToVideo = function (err) {
          if (icDone) return;
          icDone = true; clearTimeout(icTimer);
          console.warn('ImageCapture.takePhoto 실패 — video 프레임으로 대체', err);
          fallbackVideo();
        };
        var decodeRender = function (blob, mode, settings) {
          if (icDone) return;
          if (!blob || !blob.size) throw new Error('empty takePhoto blob');
          return decodePhotoBlob(blob).then(function (bmp) {
            if (icDone) return;
            var w = bmp.width || bmp.naturalWidth || 0, h = bmp.height || bmp.naturalHeight || 0;
            if (!w || !h) throw new Error('bad decoded image');
            icDone = true; clearTimeout(icTimer);
            renderFrom(bmp, w, h, 'imagecapture', mode, settings);
            if (bmp.close) { try { setTimeout(function () { try { bmp.close(); } catch (e) {} }, 0); } catch (e) {} }
          });
        };
        var takePlain = function () {
          var p;
          try { p = ic.takePhoto(); } catch (e) { p = Promise.reject(e); }
          return Promise.resolve(p);
        };
        var takeWithSettings = function (settings) {
          var p;
          try { p = ic.takePhoto(settings); } catch (e) { p = Promise.reject(e); }
          return Promise.resolve(p);
        };
        if (!ic) {
          failToVideo(new Error('ImageCapture 생성 실패'));
        } else {
          photoGetCapsSafe(ic, 500).then(function (caps) {
            if (icDone) return;
            var maxSet = photoCapMaxSettings(caps);
            if (!maxSet) {
              return takePlain().then(function (blob) { return decodeRender(blob, 'plain', null); });
            }
            // v18: 최대 해상도 설정을 명시해 요청 → 거부되면 인자 없이 한 번 재시도 → 그래도 실패하면 video 프레임
            return takeWithSettings(maxSet).then(function (blob) {
              return decodeRender(blob, 'settings', maxSet);
            }).catch(function (err1) {
              if (icDone) return;
              console.warn('ImageCapture.takePhoto(최대 해상도 설정) 실패 — 설정 없이 재시도', err1);
              return takePlain().then(function (blob) { return decodeRender(blob, 'plain', null); });
            });
          }).catch(function (err) { failToVideo(err); });
        }
      } else {
        fallbackVideo();
      }
      setTimeout(function () { finish(null); }, 8000);
    });
  }
  function fmtPhotoSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
    return Math.max(1, Math.round(bytes / 1024)) + 'KB';
  }
  function snapPhoto(kind) {
    if (photoShotBusy) return;
    if (!photoFrameReady()) {
      toast(photoStarting ? '카메라 준비 중이에요' : '카메라가 아직 준비되지 않았어요');
      return;
    }
    // v18: 누른 순간의 세대 번호·종류를 동기로 고정 — 촬영 중 입력을 고치거나 바로 닫아도 이 이름으로 저장
    var house = photoCurHouse() || '미지정';
    var shotKind = kind;
    photoShotBusy = true;
    // v18: 누르는 즉시 흰색 셔터 플래시 + 짧은 진동
    triggerPhotoFlash();
    vibrate(12);
    snapPhotoFrameBlob().then(function (res) {
      if (!res || !res.blob) { toast('촬영에 실패했어요'); return; }
      // v18: 닫기 직후에도 저장을 끝까지 마친다 (모달이 숨겨져도 다운로드·장수·토스트 진행)
      if (!photoCounts[house] || typeof photoCounts[house] !== 'object') photoCounts[house] = { A: 0, B: 0 };
      var n = photoCounts[house][shotKind] || 0;
      var fname = photoSafeHouse(house) + '-' + shotKind + (n ? String(n + 1) : '') + '.jpg';
      photoCounts[house][shotKind] = n + 1;
      savePhotoCounts();
      updatePhotoModal();
      photoLastCapture = {
        name: fname, w: res.outW, h: res.outH, bytes: res.blob.size, path: res.path,
        zoom: res.zoom, hwZoom: res.hwZoom, srcW: res.srcW, srcH: res.srcH,
        fovScale: res.fovScale, videoW: res.videoW, videoH: res.videoH,
        icMode: res.icMode || '', icSettings: res.icSettings || null
      };
      // v21 #4: 방금 찍은 사진 2초 썸네일 미리보기 (뷰파인더 왼쪽 위)
      if (photoModal && !photoModal.hidden) showPhotoThumb(res.blob, fname);
      // v21 #5: 사진 장수가 바뀌었으니 도면 빨간 점(사진 부족)도 바로 다시 그린다
      draw();
      // 촬영 즉시 다운로드 — 확인창 없음, 크롬을 떠나지 않음
      var url = URL.createObjectURL(res.blob);
      var a = document.createElement('a');
      a.href = url; a.download = fname;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { document.body.removeChild(a); } catch (e) {}
        URL.revokeObjectURL(url);
      }, 4000);
      toast(fname + ' 저장 (' + res.outW + '×' + res.outH + ' · ' + fmtPhotoSize(res.blob.size) + ')');
      vibrate(10);
    }).catch(function (err) {
      console.warn('사진 촬영 실패', err);
      toast('촬영에 실패했어요');
    }).then(function () {
      photoShotBusy = false;
      if (photoCloseAfterShot) {
        photoCloseAfterShot = false;
        if (photoModal && photoModal.hidden) stopPhotoCamera();
      }
    });
  }
  // ── v11: 두 손가락 핀치 줌 (하드웨어 zoom 있으면 applyConstraints, 없으면 CSS scale + 크롭) ──
  function photoPointerList() {
    var arr = [];
    for (var id in photoPointers) {
      if (Object.prototype.hasOwnProperty.call(photoPointers, id)) arr.push({ id: id, x: photoPointers[id].x, y: photoPointers[id].y });
    }
    return arr;
  }
  function photoPtrDist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function beginPhotoPinch() {
    var p = photoPointerList();
    if (p.length < 2) { photoPinch = null; return; }
    photoPinch = { id1: p[0].id, id2: p[1].id, dist: Math.max(1, photoPtrDist(p[0], p[1])), zoom: photoZoom };
  }
  function onPhotoPointerDown(e) {
    if (!photoCam || photoModal.hidden) return;
    photoPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (Object.keys(photoPointers).length >= 2) beginPhotoPinch();
  }
  function onPhotoPointerMove(e) {
    if (!photoPointers[e.pointerId]) return;
    photoPointers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (!photoPinch) return;
    var a = photoPointers[photoPinch.id1], b = photoPointers[photoPinch.id2];
    if (!a || !b) return;
    var d = photoPtrDist(a, b);
    if (d < 1) return;
    setPhotoZoom(photoPinch.zoom * (d / photoPinch.dist));
  }
  function onPhotoPointerUp(e) {
    if (!photoPointers[e.pointerId]) return;
    delete photoPointers[e.pointerId];
    if (Object.keys(photoPointers).length < 2) photoPinch = null;
    else beginPhotoPinch();
  }
  if (photoCam) {
    photoCam.addEventListener('pointerdown', onPhotoPointerDown);
    // 페이지 확대/스크롤로 새지 않게 두 손가락 터치 기본동작 차단
    photoCam.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches.length >= 2) { try { e.preventDefault(); } catch (err) {} }
    }, { passive: false });
    photoCam.addEventListener('touchmove', function (e) {
      if (e.touches && e.touches.length >= 2) { try { e.preventDefault(); } catch (err) {} }
    }, { passive: false });
  }
  window.addEventListener('pointermove', onPhotoPointerMove, { passive: true });
  window.addEventListener('pointerup', onPhotoPointerUp);
  window.addEventListener('pointercancel', onPhotoPointerUp);
  var photoResetHouse = null;   // v19: 확인 모달을 연 세대 번호
  function openPhotoResetConfirm() {
    if (!photoResetModal) return;
    var house = photoCurHouse() || '미지정';
    photoResetHouse = house;
    if (photoResetMsg) photoResetMsg.textContent = house + ' 사진 개수를 0장으로 초기화할까요?';
    markModalOpen(photoResetModal);
  }
  function closePhotoResetConfirm() {
    if (photoResetModal && !photoResetModal.hidden) markModalClosed(photoResetModal);
    photoResetHouse = null;
  }
  function applyPhotoReset() {
    var house = photoResetHouse || photoCurHouse() || '미지정';
    // v19: 이 세대 번호 하나만 0장으로 — 다른 세대 장수는 그대로 둔다
    delete photoCounts[house];
    savePhotoCounts();
    updatePhotoModal();
    closePhotoResetConfirm();
    draw();   // v21: 0장으로 돌아갔으니 도면 빨간 점(사진 부족) 다시 표시
    toast(house + ' 사진 개수 초기화 완료');
  }
  function openPhotoModal(targetHouse) {
    loadPhotoCounts();
    photoCloseAfterShot = false;
    if (photoResetModal && !photoResetModal.hidden) closePhotoResetConfirm();
    // v21: 사진 부족 확인창의 [사진 찍기] 로 열면 그 이전 번호(targetHouse)를 대상으로 한다
    var th = (typeof targetHouse === 'string' && targetHouse.trim() !== '') ? targetHouse.trim()
      : (numbering.lastPlaced != null ? String(numbering.lastPlaced) : '');
    photoHouseInput.value = th;
    resetPhotoThumb();
    photoLensRequest = null;
    photoLensList = []; photoLensWide = null; photoLensMain = null; photoLensActive = '1';
    photoPendingZoom = null;
    updatePhotoZoomUI();
    clearPointers();
    markModalOpen(photoModal);
    updatePhotoModal();   // v18: hidden=false 뒤에 갱신(숨김 가드 통과)
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
    startPhotoCamera();
  }
  function closePhotoModal() {
    if (photoResetModal && !photoResetModal.hidden) closePhotoResetConfirm();
    // v18: 촬영 저장 중이면 카메라 정지를 저장 완료까지 미룬다
    if (photoShotBusy) photoCloseAfterShot = true;
    else stopPhotoCamera();
    resetPhotoThumb();
    if (photoModal && !photoModal.hidden) markModalClosed(photoModal);
    photoPendingZoom = null;
  }
  if (photoFlash) photoFlash.addEventListener('animationend', function () { try { photoFlash.classList.remove('on'); } catch (e) {} });  if (photoBtn) photoBtn.addEventListener('click', openPhotoModal);
  if (photoClose) photoClose.addEventListener('click', function () { if (!modalClickAllowed(photoModal)) return; closePhotoModal(); });
  if (photoModal) photoModal.addEventListener('click', function (e) { if (e.target === photoModal && modalClickAllowed(photoModal)) closePhotoModal(); });
  // v19: 사진 개수 초기화 버튼 → 앱 스타일 확인 모달 → 이 세대만 0장으로
  if (photoReset) photoReset.addEventListener('click', function () { if (!modalClickAllowed(photoModal)) return; openPhotoResetConfirm(); });
  if (photoResetCancel) photoResetCancel.addEventListener('click', function () { if (!modalClickAllowed(photoResetModal)) return; closePhotoResetConfirm(); });
  if (photoResetModal) photoResetModal.addEventListener('click', function (e) { if (e.target === photoResetModal && modalClickAllowed(photoResetModal)) closePhotoResetConfirm(); });
  if (photoResetOk) photoResetOk.addEventListener('click', function () { if (!modalClickAllowed(photoResetModal)) return; applyPhotoReset(); });
  if (photoHouseInput) photoHouseInput.addEventListener('input', updatePhotoModal);
  // v25: 사진 촬영 창 세대 번호 ◀ / ▶ (접두사·자릿수 유지, 1 미만 불가)
  function parsePhotoHouseNumber(s) {
    var t = String(s == null ? '' : s).trim();
    var m = t.match(/^(.*?)(\d+)$/);
    if (!m) return null;
    return { prefix: m[1], num: parseInt(m[2], 10), digits: m[2].length };
  }
  function stepPhotoHouse(delta) {
    if (!photoHouseInput) return;
    var p = parsePhotoHouseNumber(photoHouseInput.value);
    if (!p) return;
    var n = p.num + delta;
    if (n < 1) n = 1;
    var digits = String(n);
    while (digits.length < p.digits) digits = '0' + digits;
    photoHouseInput.value = p.prefix + digits;
    updatePhotoModal();
    vibrate(8);
  }
  if (photoPrevBtn) photoPrevBtn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); stepPhotoHouse(-1); });
  if (photoNextBtn) photoNextBtn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); stepPhotoHouse(1); });
  if (photoABtn) photoABtn.addEventListener('click', function () { snapPhoto('A'); });
  if (photoBBtn) photoBBtn.addEventListener('click', function () { snapPhoto('B'); });
  if (photoLens05) photoLens05.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); tapPhotoZoomPreset('0.5'); });
  if (photoLens1) photoLens1.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); tapPhotoZoomPreset('1'); });
  if (photoLens2) photoLens2.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); tapPhotoZoomPreset('2'); });
  if (photoLens3) photoLens3.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); tapPhotoZoomPreset('3'); });

  // ── 히트 테스트 / 주석 조작 ────────────────────────────────────────────
  function distToSeg(px, py, ax, ay, bx, by) {
    var vx = bx - ax, vy = by - ay;
    var L2 = vx * vx + vy * vy;
    var t = L2 ? clamp(((px - ax) * vx + (py - ay) * vy) / L2, 0, 1) : 0;
    return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
  }
  function distToPolyline(px, py, pts) {
    if (!pts || !pts.length) return Infinity;
    if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
    var best = Infinity;
    for (var i = 0; i < pts.length - 1; i++) {
      var d = distToSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  }
  function distToBox(px, py, b) {
    var dx = Math.max(b.x - px, 0, px - (b.x + b.w));
    var dy = Math.max(b.y - py, 0, py - (b.y + b.h));
    return Math.hypot(dx, dy);
  }
  function annDist(a, px, py) {
    if (a.type === 'symbol') return Symbols.hitDistance(a, px, py);
    if (a.type === 'text') return distToBox(px, py, getTextBox(a));
    if (a.type === 'number') return distToBox(px, py, getNumberBox(a));
    if (a.type === 'polyline') return Math.max(0, distToPolyline(px, py, effectivePts(a)) - linePtWidth(a.kind) / 2);
    if (a.type === 'pen') return Math.max(0, distToPolyline(px, py, a.pts) - linePtWidth(a.kind) / 2);
    return Infinity;
  }
  function hitPolyline(px, py, tolPx) {
    var tol = (tolPx || HIT_RADIUS_PX) / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      if (a.type !== 'polyline' && a.type !== 'pen') continue;
      var d = annDist(a, px, py);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function hitDraggable(px, py) {
    var tol = HIT_RADIUS_PX / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      if (a.type !== 'symbol' && a.type !== 'text' && a.type !== 'number') continue;
      var d = annDist(a, px, py);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function hitAny(px, py) {
    var tol = HIT_RADIUS_PX / view.scale;
    var best = null, bestD = tol;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      var d = annDist(a, px, py);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function deleteAnnotation(a) {
    var i = annotations.indexOf(a);
    if (i < 0) return;
    pushHistory();
    annotations.splice(i, 1);
    if (rotating && rotating.uid === a.uid) { rotating = null; updateRotateHint(); }
    commit();
    vibrate(12);
    toast('지웠어요 · 되돌리기 가능');
  }

  // ── 폴리라인 스냅 / 유효 꼭짓점 ─────────────────────────────────────────
  function findSnapSymbol(pt, excludeUid) {
    if (!pt) return null;
    var best = null, bestD = Infinity;
    for (var i = annotations.length - 1; i >= 0; i--) {
      var a = annotations[i];
      if (a.page !== pageNum || a.type !== 'symbol') continue;
      if (excludeUid && a.uid === excludeUid) continue;
      var dPx = Symbols.hitDistance(a, pt.x, pt.y) * view.scale;
      if (dPx <= SNAP_TAP_PX && dPx < bestD) { bestD = dPx; best = a; }
    }
    return best;
  }
  // ── 파란 추정관거(est-poly / est-pen) 교차점 자동 트림 ────────────────────
  function segIntersect(a, b, c, d) {
    var rx = b[0] - a[0], ry = b[1] - a[1];
    var sx = d[0] - c[0], sy = d[1] - c[1];
    var den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    var qx = c[0] - a[0], qy = c[1] - a[1];
    var t = (qx * sy - qy * sx) / den;
    var u = (qx * ry - qy * rx) / den;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
    return { t: t, u: u, x: a[0] + t * rx, y: a[1] + t * ry };
  }
  function collectBlueSegments() {
    var segs = [];
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.page !== pageNum) continue;
      if ((a.type === 'polyline' && a.kind === 'est-poly') || (a.type === 'pen' && a.kind === 'est-pen')) {
        var p = a.pts || [];
        for (var k = 0; k < p.length - 1; k++) segs.push([p[k], p[k + 1]]);
      }
    }
    return segs;
  }
  // 연결관·배수관 끝점이 파란 추정관거를 지나치면 정확한 교차점에서 자른다 (T자 접합)
  function trimToBlue(pts) {
    if (!pts || pts.length < 2) return pts;
    var blues = collectBlueSegments();
    if (!blues.length) return pts;
    var out = clonePts(pts);
    var i, j, it;
    // 뒤쪽 끝: 마지막 세그먼트가 파란 선을 가로지르면 진행 방향 첫 교차점에서 자름
    var a1 = out[out.length - 2], b1 = out[out.length - 1];
    var bestT = null, bestP = null;
    for (j = 0; j < blues.length; j++) {
      it = segIntersect(a1, b1, blues[j][0], blues[j][1]);
      if (it && it.t > 1e-6 && it.t < 1 - 1e-6) {
        if (bestT === null || it.t < bestT) { bestT = it.t; bestP = [it.x, it.y]; }
      }
    }
    if (bestT !== null) {
      out[out.length - 1] = bestP;
      return out;
    }
    // 앞쪽 끝: 첫 세그먼트가 파란 선을 지나쳐 시작했으면 교차점에서 자름
    var a0 = out[0], b0 = out[1];
    var bestT0 = null, bestP0 = null;
    for (j = 0; j < blues.length; j++) {
      it = segIntersect(a0, b0, blues[j][0], blues[j][1]);
      if (it && it.t > 1e-6 && it.t < 1 - 1e-6) {
        if (bestT0 === null || it.t < bestT0) { bestT0 = it.t; bestP0 = [it.x, it.y]; }
      }
    }
    if (bestT0 !== null) {
      out[0] = bestP0;
      return out;
    }
    return out;
  }

  function trimPolylinePts(rawPts, startUid, endUid, hover, kind) {
    var out = clonePts(rawPts || []);
    if (!out.length) return out;
    var s = startUid ? findSymbolByUid(startUid) : null;
    var e = endUid ? findSymbolByUid(endUid) : null;
    if (s && out.length === 1 && hover) {
      var h0 = Symbols.rayExit(s.sym, s.rot || 0, s.size, s.cx, s.cy, hover[0], hover[1]);
      out[0] = [h0.x, h0.y];
    }
    if (s && out.length >= 2) {
      var tgt = (e && out.length === 2) ? [e.cx, e.cy] : out[1];
      var h1 = Symbols.rayExit(s.sym, s.rot || 0, s.size, s.cx, s.cy, tgt[0], tgt[1]);
      out[0] = [h1.x, h1.y];
    }
    if (e && out.length >= 2) {
      var n = out.length;
      var tgt2 = (s && n === 2) ? [s.cx, s.cy] : out[n - 2];
      var h2 = Symbols.rayExit(e.sym, e.rot || 0, e.size, e.cx, e.cy, tgt2[0], tgt2[1]);
      out[n - 1] = [h2.x, h2.y];
    }
    if (kind === 'link' || kind === 'drain') out = trimToBlue(out);
    return out;
  }
  function effectivePts(a) { return trimPolylinePts(a.pts || [], a.startSym || null, a.endSym || null, null, a.kind || 'est-poly'); }

  function addPolyPoint(p) {
    var kind = tool === 'link' ? 'link' : tool === 'drain' ? 'drain' : penMode;
    var st = lineStyle(kind);
    if (!st) return;
    if (!draftPoly || draftPoly.page !== pageNum || draftPoly.kind !== kind) {
      draftPoly = { page: pageNum, kind: kind, pts: [], hover: null, startSym: null, endSym: null };
    }
    var pts = draftPoly.pts;
    if (pts.length) {
      var last = pts[pts.length - 1];
      if (Math.hypot(p.x - last[0], p.y - last[1]) * view.scale < 8) return;
    }
    var sym = st.snap ? findSnapSymbol({ x: p.x, y: p.y }, pts.length ? draftPoly.startSym : null) : null;
    if (pts.length === 0) {
      draftPoly.startSym = sym ? sym.uid : null;
      draftPoly.endSym = null;
    } else {
      draftPoly.endSym = sym ? sym.uid : null;
    }
    pts.push([p.x, p.y]);
    draftPoly.hover = null;
    updatePolyBar();
    draw();
    vibrate(8);
  }
  function finishPoly(closed) {
    if (!draftPoly) return;
    if (draftPoly.pts.length < 2) { toast('점을 2개 이상 찍어 주세요'); return; }
    var isClosed = closed === true && draftPoly.kind === 'new-poly' && draftPoly.pts.length >= 2;
    pushHistory();
    annotations.push({
      type: 'polyline', uid: uid(), kind: draftPoly.kind, page: draftPoly.page,
      pts: clonePts(draftPoly.pts), startSym: draftPoly.startSym || null, endSym: draftPoly.endSym || null,
      width: linePtWidth(draftPoly.kind), color: kindColor(draftPoly.kind), closed: isClosed
    });
    draftPoly = null;
    updatePolyBar();
    commit();
    vibrate(10);
  }

  function stampSymbol(p) {
    var sym = Symbols.SYMBOLS[currentSymbol];
    pushHistory();
    var ann = {
      type: 'symbol', uid: uid(), sym: sym.id, page: pageNum,
      cx: p.x, cy: p.y, size: curSymbolSize(), color: SYMBOL_COLOR,
      ownerNum: numbering.lastPlaced != null ? numbering.lastPlaced : null   // v9: 이 심볼이 속한 세대 넘버링
    };
    if (sym.id === 'gate') ann.rot = 0;
    annotations.push(ann);
    lastStampedSymbolId = sym.id;   // v7 A안: 직전에 찍은 심볼 기억 (이동·화면이동으로는 초기화하지 않음)
    if (sym.id === 'gate') { rotating = { uid: ann.uid }; updateRotateHint(); }
    commit();
    vibrate(14);
  }

  // ── v7 A안: 같은 심볼 연속 입력 확인창 ──────────────────────────────────
  function openDupModal() {
    if (!pendingDup) return;
    dupSymbolIcon.innerHTML = Symbols.svgFor(pendingDup.symId, 88, { tray: true });
    clearPointers();
    markModalOpen(dupSymbolModal);
  }
  function closeDupModal(place) {
    var pd = pendingDup;
    pendingDup = null;
    markModalClosed(dupSymbolModal);
    if (place && pd) stampSymbol(pd.p);
  }
  dupCancel.addEventListener('click', function () {
    if (!modalClickAllowed(dupSymbolModal)) return;
    closeDupModal(false);
  });
  dupOk.addEventListener('click', function () {
    if (!modalClickAllowed(dupSymbolModal)) return;
    closeDupModal(true);
  });
  dupSymbolModal.addEventListener('click', function (e) {
    if (e.target === dupSymbolModal && modalClickAllowed(dupSymbolModal)) closeDupModal(false);
  });

  function finishPen(ann) {
    activeDraw = null;
    if (!ann || !ann.pts || !ann.pts.length) return;
    if (ann.pts.length === 1) ann.pts.push([ann.pts[0][0] + 0.02, ann.pts[0][1] + 0.02]);
    ann.width = linePtWidth(ann.kind); ann.color = kindColor(ann.kind);
    pushHistory();
    annotations.push(ann);
    commit();
    vibrate(8);
  }

  // ── 정점 편집 모드 (연결관·배수관·펜 탭에서 1초 꾹 누르기) ───────────────
  function cancelLongPress() {
    if (!longPress) return;
    clearTimeout(longPress.timer);
    longPress = null;
  }
  function scheduleLongPress(pointerId, pos, page) {
    cancelLongPress();
    var lp = { pointerId: pointerId, pos: { x: pos.x, y: pos.y }, page: page, timer: null };
    lp.timer = setTimeout(function () {
      if (longPress !== lp) return;
      longPress = null;
      tryEnterVertexEdit(lp.page);
    }, LONG_PRESS_MS);
    longPress = lp;
  }
  function tryEnterVertexEdit(pagePt) {
    if (vertexEdit) return false;
    var ann = hitPolyline(pagePt.x, pagePt.y, HIT_RADIUS_PX);
    if (!ann) return false;
    if (single && single.mode === 'pen') { activeDraw = null; }
    if (draftPoly) { draftPoly = null; }
    single = null; activeDraw = null;
    vertexEdit = { uid: ann.uid, dragIdx: -1 };
    updatePolyBar(); updateVertexBar();
    vibrate(24);
    draw();
    toast('정점 편집 · 꼭짓점을 끌어 옮겨요');
    return true;
  }
  function exitVertexEdit(doCommit) {
    if (!vertexEdit) return;
    vertexEdit = null;
    updateVertexBar();
    if (doCommit) commit(); else draw();
  }
  function hitVertexHandle(ann, px, py) {
    var pts = ann.pts || [];
    var tol = HIT_RADIUS_PX / view.scale;
    var best = -1, bestD = tol;
    for (var i = 0; i < pts.length; i++) {
      var d = Math.hypot(pts[i][0] - px, pts[i][1] - py);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  function drawVertexHandles(ctx, ann) {
    var pts = ann.pts || [];
    var col = kindColor(ann.kind);
    var hr = 9 / view.scale, hw = 2.6 / view.scale;
    ctx.save();
    // 편집 중인 선 강조(흰 테 + 레이어 색)
    if (pts.length > 1 && pts.length <= 400) {
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 5.5 / view.scale;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2 / view.scale;
      ctx.stroke();
    }
    var step = pts.length > 80 ? Math.ceil(pts.length / 80) : 1;
    for (var k = 0; k < pts.length; k++) {
      if (step > 1 && k % step !== 0 && k !== pts.length - 1) continue;
      var isDrag = !!(vertexEdit && vertexEdit.dragIdx === k);
      ctx.beginPath();
      ctx.arc(pts[k][0], pts[k][1], hr, 0, Math.PI * 2);
      ctx.fillStyle = isDrag ? col : '#ffffff';
      ctx.fill();
      ctx.lineWidth = hw;
      ctx.strokeStyle = isDrag ? '#ffffff' : col;
      ctx.stroke();
    }
    ctx.restore();
  }

  // ── 포인터 제스처 ──────────────────────────────────────────────────────
  function startGesture() {
    var vals = Array.from(pointers.values());
    if (vals.length < 2) { gesture = null; return; }
    var a = vals[0], b = vals[1];
    var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gesture = {
      startDist: Math.max(1, dist(a, b)),
      startMid: mid,
      startView: { scale: view.scale, tx: view.tx, ty: view.ty }
    };
  }
  function updateGesture() {
    var vals = Array.from(pointers.values());
    if (vals.length < 2 || !gesture) return;
    var a = vals[0], b = vals[1];
    var d = dist(a, b);
    var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    var g = gesture;
    var ns = clamp(g.startView.scale * (d / g.startDist), minScale(), maxScale());
    var k = ns / g.startView.scale;
    view.scale = ns;
    var um = cssUnrotate(mid.x, mid.y), us = cssUnrotate(g.startMid.x, g.startMid.y);
    view.tx = um.x - (us.x - g.startView.tx) * k;
    view.ty = um.y - (us.y - g.startView.ty) * k;
    clampView();
    if (draftPoly) draftPoly.hover = toPage(mid);
    draw();
    onViewChanged();
  }

  // pointerup 유실(pointercancel·캡처 해제·창 전환·모달 열기)로 포인터가 남아 제스처가 막히지 않게 정리
  function clearPointers() {
    cancelLongPress();
    if (single && single.timer) { clearTimeout(single.timer); single.timer = null; }
    if (pointers.size) pointers.clear();
    gesture = null; single = null; activeDraw = null; suppressSingle = false;
  }
  function resetPointersSafe() {
    if (pointers.size || single || gesture || longPress || activeDraw) {
      clearPointers();
      draw();
    }
  }

  function cancelSingle() {
    cancelLongPress();
    if (!single) return;
    var s = single;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.mode === 'pen') {
      activeDraw = null; // 두 손가락 제스처 시작 시 그리던 획은 버림
    } else if (s.mode === 'drag' && s.moved) {
      commit();
    } else if (s.mode === 'rotate') {
      rotating = null; updateRotateHint();
      if (s.moved) commit();
    } else if (s.mode === 'vertex' && s.moved) {
      commit();
    }
    single = null;
    activeDraw = null;
  }

  function handleTap(p, s) {
    if (vertexEdit) return;
    if (tool === 'numbering') {
      // 캔버스 탭의 호환 click 이 방금 뜬 모달을 바로 누르지 않도록 조금 늦게 연다
      if (numbering.base == null) { openModalLater(function () { openNumberModal(false); }); return; }
      maybePlaceNumberChecked(p);   // v21 #2: 이전 번호 사진이 2장 미만이면 확인창 먼저
    } else if (tool === 'symbol') {
      var sym = Symbols.SYMBOLS[currentSymbol];
      if (lastStampedSymbolId === sym.id) {
        // v7 A안: 직전과 같은 심볼이면 무조건 확인창 (이동·드래그 후에도)
        pendingDup = { p: { x: p.x, y: p.y }, symId: sym.id };
        openModalLater(function () { openDupModal(); });
        return;
      }
      stampSymbol(p);
    } else if (tool === 'text') {
      // v22: 먼저 고른 대기 글자가 있으면 이 탭에서 바로 배치, 없으면 기존처럼 선택창을 연다
      if (pendingTextChoice) placePendingTextAt(p);
      else openModalLater(function () { openTextModal(p); });
    } else if (tool === 'link' || tool === 'drain') {
      addPolyPoint(p);
    } else if (tool === 'pen') {
      if (!isFreehandPen()) addPolyPoint(p);
    } else if (tool === 'eraser') {
      if (s && s.eraseTarget) deleteAnnotation(s.eraseTarget);
    }
  }

  function startSingle(e, pos) {
    var page = toPage(pos);
    var ptype = (e && e.pointerType) || 'mouse';
    // 정점 편집 모드: 꼭짓점 손잡이 끌기 / 빈 곳은 팬
    if (vertexEdit) {
      var annV = findAnnByUid(vertexEdit.uid);
      if (!annV) { exitVertexEdit(false); }
      else {
        var hIdx = hitVertexHandle(annV, page.x, page.y);
        if (hIdx >= 0) {
          vertexEdit.dragIdx = hIdx;
          single = { mode: 'vertex', ann: annV, idx: hIdx, startPos: pos, moved: false };
          draw();
          return;
        }
        single = { mode: 'pending', startPos: pos, startPage: page, pointerType: ptype, eraseTarget: null };
        return;
      }
    }
    // 대문 회전 상태
    if (rotating) {
      var annR = findAnnByUid(rotating.uid);
      if (annR) {
        var cpos = pageToCss(annR.cx, annR.cy);
        single = {
          mode: 'rotate', ann: annR, startPos: pos,
          startAng: Math.atan2(pos.y - cpos.y, pos.x - cpos.x),
          startRot: annR.rot || 0, moved: false
        };
        return;
      }
      rotating = null; updateRotateHint();
    }
    // 폴리라인 그리는 중(1번째 점 이후): 누르고 끌면 가상선, 손 떼면 그 자리에 꽂힘
    if (isPolyTool() && draftPoly && draftPoly.pts.length >= 1) {
      single = { mode: 'poly-drag', startPos: pos, pointerType: ptype };
      draftPoly.hover = page;
      draw();
      return;
    }
    // 연결관·배수관·펜 탭: 그리기 전(유휴)에 1초 꾹 누르면 정점 편집
    if ((tool === 'link' || tool === 'drain' || tool === 'pen') && !draftPoly) {
      var polyHit = hitPolyline(page.x, page.y, HIT_RADIUS_PX);
      if (polyHit) scheduleLongPress(e.pointerId, pos, page);
    }
    // 지우개: 순수 삭제만 — 끌기/이동 없음, 탭한 대상 삭제
    if (tool === 'eraser') {
      single = { mode: 'pending', startPos: pos, startPage: page, pointerType: ptype, eraseTarget: hitAny(page.x, page.y) };
      return;
    }
    // 기존 심볼/글자/넘버링 잡기 (모든 탭)
    // v9: 바로 이동하지 않고 300ms 꾹 누른 뒤에만 이동한다. 그 전에 10px 넘게 끌면 화면 팬.
    var hitD = hitDraggable(page.x, page.y);
    if (hitD) {
      var hs = {
        mode: 'hold-drag', ann: hitD, startPos: pos, startPage: page, moved: false, armed: false, timer: null,
        orig: (hitD.type === 'symbol') ? { cx: hitD.cx, cy: hitD.cy } : { x: hitD.x, y: hitD.y }
      };
      hs.timer = setTimeout(function () {
        if (single !== hs || hs.mode !== 'hold-drag') return;
        hs.timer = null;
        hs.mode = 'drag';
        hs.armed = true;
        vibrate(10);
        draw();
      }, DRAG_HOLD_MS);
      single = hs;
      return;
    }
    // 자유 펜
    if (isFreehandPen()) {
      var ann = {
        type: 'pen', uid: uid(), kind: penMode, page: pageNum,
        pts: [[page.x, page.y]], width: linePtWidth(penMode), color: kindColor(penMode)
      };
      single = { mode: 'pen', ann: ann, lastCss: pos };
      activeDraw = ann;
      draw();
      return;
    }
    single = { mode: 'pending', startPos: pos, startPage: page, pointerType: ptype, eraseTarget: null };
  }

  function moveSingle(e, pos) {
    if (!single) return;
    var s = single;
    if (s.mode === 'pan') {
      panBy(pos.x - s.last.x, pos.y - s.last.y);
      s.last = pos;
      clampView();
      if (draftPoly && isPolyTool()) draftPoly.hover = toPage(pos);
      draw();
      onViewChanged();
      return;
    }
    if (s.mode === 'hold-drag') {
      // v9: 꾹 누르기 전(300ms)에 끌면 오브젝트를 옮기지 않고 도면을 팬으로 민다
      if (dist(pos, s.startPos) > DRAG_HOLD_TOL) {
        if (s.timer) { clearTimeout(s.timer); s.timer = null; }
        var hdx = pos.x - s.startPos.x, hdy = pos.y - s.startPos.y;
        panBy(hdx, hdy);
        clampView();
        single = { mode: 'pan', last: pos };
        draw();
        onViewChanged();
      }
      return;
    }
    if (s.mode === 'pending') {
      // 꾹 누르는 중에는 흔들림(20px)까지 봐주고 팬으로 넘어가지 않는다
      var pendingTol = longPress ? LONG_PRESS_MOVE_TOL : 6;
      if (dist(pos, s.startPos) > pendingTol) {
        var dx = pos.x - s.startPos.x, dy = pos.y - s.startPos.y;
        panBy(dx, dy);
        clampView();
        single = { mode: 'pan', last: pos };
        draw();
        onViewChanged();
      }
      return;
    }
    if (s.mode === 'drag') {
      if (!s.moved) {
        if (dist(pos, s.startPos) <= 6) return;
        s.moved = true;
        pushHistory();
      }
      var pg = toPage(pos);
      var ddx = pg.x - s.startPage.x, ddy = pg.y - s.startPage.y;
      var a = s.ann;
      if (a.type === 'symbol') { a.cx = s.orig.cx + ddx; a.cy = s.orig.cy + ddy; }
      else { a.x = s.orig.x + ddx; a.y = s.orig.y + ddy; }
      draw();
      return;
    }
    if (s.mode === 'rotate') {
      if (!s.moved) {
        if (dist(pos, s.startPos) <= 4) return;
        s.moved = true;
        pushHistory();
      }
      var ann = s.ann;
      var cpos = pageToCss(ann.cx, ann.cy);
      var ang = Math.atan2(pos.y - cpos.y, pos.x - cpos.x);
      ann.rot = s.startRot + (ang - s.startAng);
      draw();
      return;
    }
    if (s.mode === 'pen') {
      if (dist(pos, s.lastCss) >= 1.3) {
        var p = toPage(pos);
        s.ann.pts.push([p.x, p.y]);
        if (s.ann.pts.length > 2500) s.ann.pts.splice(1, 1);
        s.lastCss = pos;
        draw();
      }
      return;
    }
    if (s.mode === 'poly-drag') {
      // 누르고 끄는 동안 가상선 + 십자선이 손가락을 따라감
      if (draftPoly && isPolyTool()) {
        draftPoly.hover = toPage(pos);
        draw();
      }
      return;
    }
    if (s.mode === 'vertex') {
      if (!s.moved) {
        if (dist(pos, s.startPos) <= 4) return;
        s.moved = true;
        pushHistory();
      }
      var pv = toPage(pos);
      s.ann.pts[s.idx] = [pv.x, pv.y];
      draw();
      return;
    }
  }

  function upSingle(e, pos) {
    cancelLongPress();
    if (!single) return;
    var s = single;
    if (s.mode === 'poly-drag') {
      // 손을 떼면 그 자리(손 뗀 좌표)에 꼭짓점 확정
      if (draftPoly && isPolyTool()) {
        draftPoly.hover = null;
        addPolyPoint(toPage(pos));
      }
      return;
    }
    if (s.mode === 'vertex') {
      if (s.moved) { vertexEdit && (vertexEdit.dragIdx = -1); commit(); toast('꼭짓점 옮겼어요'); }
      draw();
      return;
    }
    if (s.mode === 'rotate') {
      var ann = s.ann;
      rotating = null;
      updateRotateHint();
      commit();
      if (s.moved) {
        var dg = Math.round(((-ann.rot * 180 / Math.PI) % 360 + 360) % 360);
        toast('대문 각도 ' + dg + '° · 고정');
      } else {
        toast('대문 각도 고정');
      }
      return;
    }
    if (s.mode === 'hold-drag') {
      if (s.timer) { clearTimeout(s.timer); s.timer = null; }
      handleTap(toPage(pos), s);
      return;
    }
    if (s.mode === 'drag') {
      if (s.moved) { commit(); toast('옮겼어요'); }
      else if (s.armed) { draw(); }   // v9: 꾹 눌렀다 그대로 뗀 경우 — 옮기기만, 탭 동작 없음
      else if (tool === 'eraser') { deleteAnnotation(s.ann); }
      else {
        // 끌지 않고 탭만 했으면 원래 탭 동작 (넘버링·심볼·글자·폴리라인 스냅 꼭짓점)
        handleTap(toPage(pos), s);
      }
      return;
    }
    if (s.mode === 'pen') { finishPen(s.ann); return; }
    if (s.mode === 'pan') { return; }
    if (s.mode === 'pending') {
      var p = toPage(pos);
      if (vertexEdit) { exitVertexEdit(true); return; } // 빈 곳 탭 → 정점 편집 종료
      handleTap(p, s);
      return;
    }
  }

  function onDown(e) {
    if (!hasDoc() || busyCount > 0) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (searchJumpAnim) cancelNumberJump();   // v21: 이동 중 손가락이 닿으면 애니메이션 중단
    if (e.cancelable) e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    var pos = localXY(e);
    pointers.set(e.pointerId, pos);
    if (pointers.size === 1) {
      if (!suppressSingle) startSingle(e, pos);
    } else if (pointers.size === 2) {
      cancelLongPress();
      cancelSingle();
      startGesture();
    }
  }
  function onMove(e) {
    if (!hasDoc()) return;
    var pos = localXY(e);
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse' && draftPoly && isPolyTool()) {
        draftPoly.hover = toPage(pos);
        draw();
      }
      return;
    }
    pointers.set(e.pointerId, pos);
    if (longPress && Math.hypot(pos.x - longPress.pos.x, pos.y - longPress.pos.y) > LONG_PRESS_MOVE_TOL) cancelLongPress();
    if (pointers.size >= 2 && gesture) { updateGesture(); return; }
    if (single) moveSingle(e, pos);
  }
  function onUp(e) {
    if (!pointers.has(e.pointerId)) return;
    var pos = localXY(e);
    pointers.delete(e.pointerId);
    cancelLongPress();
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    if (gesture) {
      if (pointers.size < 2) {
        gesture = null;
        suppressSingle = pointers.size > 0;
      }
      if (pointers.size === 0) {
        suppressSingle = false;
        onViewChanged();
      }
      return;
    }
    if (single) {
      upSingle(e, pos);
      single = null;
      activeDraw = null;
    }
    if (pointers.size === 0) {
      var wasSuppressed = suppressSingle;
      suppressSingle = false;
      // 손을 뗀 뒤: 팬이었든 아니든 지금 화면 기준으로 선명 프레임을 정리한다.
      // (카메라가 그대로면 onViewChanged 가 아무 것도 쓰지 않는다)
      if (wasSuppressed || !gesture) onViewChanged();
    }
  }

  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('lostpointercapture', onUp);
  window.addEventListener('blur', resetPointersSafe);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      resetPointersSafe();
      // v10: 앱이 뒤로 가면 카메라·RAM 즉시 해제, 돌아오면 모달이 열려 있을 때만 다시 켬
      if (photoModal && !photoModal.hidden) stopPhotoCamera();
      flushViewSave();
    } else if (photoModal && !photoModal.hidden && !photoStream && !photoStarting) {
      startPhotoCamera();
    }
  });
  canvas.addEventListener('pointerleave', function (e) {
    if (hasDoc() && e.pointerType === 'mouse' && pointers.size === 0 && draftPoly && draftPoly.hover) {
      draftPoly.hover = null;
      draw();
    }
  });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  canvas.addEventListener('wheel', function (e) {
    if (!hasDoc()) return;
    e.preventDefault();
    var pos = localXY(e);
    var factor = Math.exp(-e.deltaY * 0.0016);
    zoomAt(pos, factor);
    if (draftPoly && isPolyTool()) draftPoly.hover = toPage(pos);
    draw();
    onViewChanged();
  }, { passive: false });

  // ── PDF 내보내기 (pdf-lib, 원본 벡터 유지) ─────────────────────────────
  function simplifyPts(pts, tol) {
    if (pts.length <= 2) return pts;
    var out = [pts[0]];
    var last = pts[0];
    for (var i = 1; i < pts.length - 1; i++) {
      var p = pts[i];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= tol) { out.push(p); last = p; }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function blobToArrayBuffer(b) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = reject;
      fr.readAsArrayBuffer(b);
    });
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { document.body.removeChild(a); } catch (e) {}
      URL.revokeObjectURL(url);
    }, 4000);
  }
  // v26: 작업자 이름 — 파일명·드라이브 폴더 구분 전용 (조사자 HT와 별도, CSV 조사자 값에는 영향 없음)
  var WORKER_NAME_KEY = 'pdfmark:workerName:v1';
  function sanitizeWorkerName(v) {
    return String(v == null ? '' : v).replace(/[\\/:*?"<>|]/g, '_').replace(/^\s+|\s+$/g, '');
  }
  var workerName = '';
  try { workerName = sanitizeWorkerName(localStorage.getItem(WORKER_NAME_KEY) || ''); } catch (e) {}
  function getWorkerName() { return workerName; }
  function setWorkerName(v) {
    workerName = sanitizeWorkerName(v);
    try { localStorage.setItem(WORKER_NAME_KEY, workerName); } catch (e) {}
    return workerName;
  }
  function timestampName() {
    var dt = new Date();
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return dt.getFullYear() + p2(dt.getMonth() + 1) + p2(dt.getDate()) + '_' + p2(dt.getHours()) + p2(dt.getMinutes());
  }
  // v25: 파일명 시간순 통일 — {YYYYMMDD_HHMM}_{도면명}[_작업일보|_복원백업|_마킹].{ext}
  // v26: 작업자가 있으면 타임스탬프 바로 뒤·도면명 앞에 `{작업자}_` 삽입
  //   예) 20261225_2300_zam_도면명.dxf · 비우면 v25와 100% 동일
  //  · 도면명(pdfBaseName): pdfName 에서 .pdf 제거 + 파일명 금지문자 치환 + 공백만 정리(긴 접미사는 그대로 둔다)
  function pdfBaseName() {
    var n = String(pdfName || 'drawing').replace(/\.(pdf|dxf)$/i, '');
    n = n.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
    return n || 'drawing';
  }
  function exportFileNames(ts) {
    var t = ts || timestampName();
    var b = pdfBaseName();
    var w = workerName ? workerName + '_' : '';
    var sfx = docMode === 'dxf' ? '_수정본' : '';   // v29: DXF 모드는 원본에 마킹을 합친 수정본 DXF
    return {
      dxf: t + '_' + w + b + sfx + '.dxf',
      csv: t + '_' + w + b + '_작업일보.csv',
      json: t + '_' + w + b + '_복원백업.json',
      pdf: t + '_' + w + b + '_마킹.pdf'
    };
  }
  // v29: DXF 모드 [저장] 모달 — PDF 전용 문구가 혼동되지 않게 DXF 안내로 바꾼다
  function syncSaveModalMode() {
    var isD = docMode === 'dxf';
    var strong = saveAllBtn.querySelector('strong'), sub = saveAllBtn.querySelector('span');
    var note = document.getElementById('saveDxfNote');
    if (isD) {
      if (strong) strong.textContent = '전체 저장 · 백업';
      if (sub) sub.textContent = '원본 DXF에 마킹을 합친 수정본 DXF · 작업일보 CSV · 복원용 JSON 3종';
      savePdfBtn.hidden = true;
      if (note) note.hidden = false;
    } else {
      if (strong) strong.textContent = '전체 저장 · 백업';
      if (sub) sub.textContent = 'DXF · CSV · 복원용 JSON 3종 한 번에 저장';
      savePdfBtn.hidden = false;
      if (note) note.hidden = true;
    }
  }
  // v25: 100% 무손실 복원용 백업 JSON (스키마 고정) — v26: workerName 추가
  function buildBackupData() {
    if (!wl) loadWorklog();
    loadPhotoCounts();
    return {
      app: 'pdf-mark',
      version: 26,
      savedAt: new Date().toISOString(),
      pdfName: pdfName,
      pdfSize: pdfSize,
      workerName: workerName,
      annotations: JSON.parse(JSON.stringify(annotations)),
      page: pageNum,
      numberCfg: { enabled: !!numberCfg.enabled, prefix: numberCfg.prefix, padDigits: numberCfg.padDigits },
      autoFillMode: autoFillMode,
      photoCounts: JSON.parse(JSON.stringify(photoCounts)),
      worklog: wl ? {
        v: 2,
        header: JSON.parse(JSON.stringify(wl.header)),
        cols: JSON.parse(JSON.stringify(wl.cols)),
        customRows: JSON.parse(JSON.stringify(wl.customRows || [])),
        lastSurveyDate: wlLastSurveyDate || ''
      } : null
    };
  }
  // v25: [전체 저장 · 백업] — DXF + 작업일보 CSV + 복원용 .json 3종을 한 번에 폰 Download로 저장
  // v29: DXF 모드에서는 원본 DXF 바이트에 _HT_* 마킹을 합친 '_수정본.dxf' (cp949 등 원본 인코딩 유지)를 저장
  function bytesToBase64(u8) {
    var CH = 0x8000, parts = [];
    for (var i = 0; i < u8.length; i += CH) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CH)));
    }
    return btoa(parts.join(''));
  }
  function buildDxfModeExport() {
    return window.PDFMarkDXF.buildModifiedDXF({
      annotations: annotations,
      symbols: Symbols,
      lineStyles: LINE_STYLES,
      numberLayer: NUMBER_STYLE.layer, numberColor: NUMBER_STYLE.trueColor, numberAci: NUMBER_STYLE.aci,
      textLayer: TEXT_STYLE.layer, textColor: TEXT_STYLE.trueColor, textAci: TEXT_STYLE.aci,
      effectivePts: effectivePts
    });
  }
  function exportAllAndAskBackup() {
    if (!hasDoc()) return;
    try {
      var ts = timestampName();
      var names = exportFileNames(ts);
      var dxf = null, dxfBytes = null, merged = null;
      if (docMode === 'dxf') {
        merged = buildDxfModeExport();
        dxfBytes = merged.bytes;
      } else {
        dxf = buildDXF();
      }
      var csv = '\ufeff' + buildWorklogCsv();
      var backup = buildBackupData();
      var jsonText = JSON.stringify(backup, null, 2);
      var dxfBlob = dxfBytes ? new Blob([dxfBytes], { type: 'application/dxf' }) : new Blob([dxf], { type: 'application/dxf' });
      downloadBlob(dxfBlob, names.dxf);
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), names.csv);
      downloadBlob(new Blob([jsonText], { type: 'application/json;charset=utf-8' }), names.json);
      toast('전체 저장 완료 (DXF · CSV · 복원백업)');
      // DXF 모드 원본은 cp949 등 ASCII 가 아닌 바이트가 있어 base64(isBase64:true) 로 올린다
      var dxfFilePayload = dxfBytes
        ? { name: names.dxf, mimeType: 'application/dxf', content: bytesToBase64(dxfBytes), isBase64: true }
        : { name: names.dxf, mimeType: 'application/dxf', content: dxf, isBase64: false };
      var drivePayload = {
        projectName: pdfBaseName(),
        files: [
          dxfFilePayload,
          { name: names.csv, mimeType: 'text/csv;charset=utf-8', content: csv, isBase64: false },
          { name: names.json, mimeType: 'application/json;charset=utf-8', content: jsonText, isBase64: false }
        ]
      };
      if (workerName) drivePayload.deviceName = workerName;   // v26: 작업자 있을 때만 (비우면 키 생략)
      openDriveBackupConfirm(drivePayload);
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', '전체 저장에 실패했어요: ' + (err && err.message ? err.message : err));
    }
  }

  async function exportText(PDFLib, doc, page, a, toPdf, pw, ph, box) {
    var b = box;
    var pxPerPt = clamp(Math.ceil(96 / a.size), 4, 80);
    if (b.w * pxPerPt > 4096) pxPerPt = Math.max(4, 4096 / b.w);
    if (b.h * pxPerPt > 4096) pxPerPt = Math.max(4, 4096 / b.h);
    var cv = document.createElement('canvas');
    cv.width = Math.max(2, Math.ceil(b.w * pxPerPt));
    cv.height = Math.max(2, Math.ceil(b.h * pxPerPt));
    var c = cv.getContext('2d');
    c.scale(pxPerPt, pxPerPt);
    if (a.bg) {
      c.fillStyle = '#ffffff';
      roundRectPath(c, 0, 0, b.w, b.h, a.size * 0.18);
      c.fill();
    }
    c.fillStyle = a.type === 'number' ? NUMBER_STYLE.color : TEXT_STYLE.color;
    c.font = fontString(a.size);
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    var nLines = b.lines.length;
    var cy0 = b.h / 2 - (nLines - 1) * b.lineH / 2;
    for (var i = 0; i < nLines; i++) c.fillText(b.lines[i], b.w / 2, cy0 + i * b.lineH);
    var blob = await new Promise(function (res) { cv.toBlob(res, 'image/png'); });
    var buf = await blobToArrayBuffer(blob);
    var img = await doc.embedPng(buf);
    var bl = toPdf(b.x, b.y + b.h);
    page.drawImage(img, { x: bl.x, y: bl.y, width: b.w, height: b.h });
  }

  async function exportPdf() {
    if (!pdfBytes || !pdfJsDoc) return;
    setBusy(true, 'PDF 저장 중…');
    try {
      var PDFLib = window.PDFLib;
      var doc = await PDFLib.PDFDocument.load(pdfBytes.slice(0), { ignoreEncryption: true });
      var pages = doc.getPages();

      for (var i = 0; i < numPages; i++) {
        var anns = annotations.filter(function (a) { return a.page === i + 1; });
        if (!anns.length) continue;
        if (i >= pages.length) break;
        var page = pages[i];
        var pg = await pdfJsDoc.getPage(i + 1);
        var vp = pg.getViewport({ scale: 1 });
        var t = vp.transform;
        var det = t[0] * t[3] - t[1] * t[2];
        var toPdf = (function (t, det) {
          return function (x, y) {
            return {
              x: (t[3] * (x - t[4]) - t[2] * (y - t[5])) / det,
              y: (-t[1] * (x - t[4]) + t[0] * (y - t[5])) / det
            };
          };
        })(t, det);

        for (var k = 0; k < anns.length; k++) {
          var a = anns[k];
          if (a.type === 'symbol') {
            Symbols.exportToPdf(PDFLib, page, a, toPdf);
          } else if (a.type === 'polyline') {
            var st = lineStyle(a.kind) || LINE_STYLES['est-poly'];
            var pts = effectivePts(a).map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, pts, { stroke: st.color, cap: 'round', join: 'round', close: !!a.closed }, linePtWidth(a.kind));
          } else if (a.type === 'pen') {
            var stp = lineStyle(a.kind) || LINE_STYLES['est-pen'];
            var simp = simplifyPts(a.pts, Math.max(LINE_WIDTH * 0.12, 0.3));
            var ppts = simp.map(function (p) { return toPdf(p[0], p[1]); });
            Symbols.emitPath(PDFLib, page, ppts, { stroke: stp.color, cap: 'round', join: 'round' }, linePtWidth(a.kind));
          } else if (a.type === 'text') {
            await exportText(PDFLib, doc, page, a, toPdf, vp.width, vp.height, getTextBox(a, vp.width, vp.height));
          } else if (a.type === 'number') {
            await exportText(PDFLib, doc, page, a, toPdf, vp.width, vp.height, getNumberBox(a, vp.width, vp.height));
          }
        }
      }

      var out = await doc.save();
      var blob = new Blob([out], { type: 'application/pdf' });
      var fname = exportFileNames(timestampName()).pdf;
      downloadBlob(blob, fname);
      toast('PDF 저장 완료');
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', 'PDF로 저장하지 못했어요: ' + (err && err.message ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  // ── DXF 내보내기 (AC1021 UTF-8, BLOCK/INSERT, LWPOLYLINE, TEXT, true color) ──
  var DXF_TEMPLATE = "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1021\n9\n$ACADMAINTVER\n70\n25\n9\n$DWGCODEPAGE\n3\nANSI_1252\n9\n$LASTSAVEDBY\n1\nezdxf\n9\n$INSBASE\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$EXTMIN\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$EXTMAX\n10\n__EXTMAX_X__\n20\n__EXTMAX_Y__\n30\n0.0\n9\n$LIMMIN\n10\n0.0\n20\n0.0\n9\n$LIMMAX\n10\n__EXTMAX_X__\n20\n__EXTMAX_Y__\n9\n$ORTHOMODE\n70\n0\n9\n$REGENMODE\n70\n1\n9\n$FILLMODE\n70\n1\n9\n$QTEXTMODE\n70\n0\n9\n$MIRRTEXT\n70\n1\n9\n$LTSCALE\n40\n1.0\n9\n$ATTMODE\n70\n1\n9\n$TEXTSIZE\n40\n2.5\n9\n$TRACEWID\n40\n1.0\n9\n$TEXTSTYLE\n7\nStandard\n9\n$CLAYER\n8\n0\n9\n$CELTYPE\n6\nByLayer\n9\n$CECOLOR\n62\n256\n9\n$CELTSCALE\n40\n1.0\n9\n$DISPSILH\n70\n0\n9\n$DIMSCALE\n40\n1.0\n9\n$DIMASZ\n40\n2.5\n9\n$DIMEXO\n40\n0.625\n9\n$DIMDLI\n40\n3.75\n9\n$DIMRND\n40\n0.0\n9\n$DIMDLE\n40\n0.0\n9\n$DIMEXE\n40\n1.25\n9\n$DIMTP\n40\n0.0\n9\n$DIMTM\n40\n0.0\n9\n$DIMTXT\n40\n2.5\n9\n$DIMCEN\n40\n2.5\n9\n$DIMTSZ\n40\n0.0\n9\n$DIMTOL\n70\n0\n9\n$DIMLIM\n70\n0\n9\n$DIMTIH\n70\n0\n9\n$DIMTOH\n70\n0\n9\n$DIMSE1\n70\n0\n9\n$DIMSE2\n70\n0\n9\n$DIMTAD\n70\n1\n9\n$DIMZIN\n70\n8\n9\n$DIMBLK\n1\n\n9\n$DIMASO\n70\n1\n9\n$DIMSHO\n70\n1\n9\n$DIMPOST\n1\n\n9\n$DIMAPOST\n1\n\n9\n$DIMALT\n70\n0\n9\n$DIMALTD\n70\n3\n9\n$DIMALTF\n40\n0.03937007874\n9\n$DIMLFAC\n40\n1.0\n9\n$DIMTOFL\n70\n1\n9\n$DIMTVP\n40\n0.0\n9\n$DIMTIX\n70\n0\n9\n$DIMSOXD\n70\n0\n9\n$DIMSAH\n70\n0\n9\n$DIMBLK1\n1\n\n9\n$DIMBLK2\n1\n\n9\n$DIMSTYLE\n2\nISO-25\n9\n$DIMCLRD\n70\n0\n9\n$DIMCLRE\n70\n0\n9\n$DIMCLRT\n70\n0\n9\n$DIMTFAC\n40\n1.0\n9\n$DIMGAP\n40\n0.625\n9\n$DIMJUST\n70\n0\n9\n$DIMSD1\n70\n0\n9\n$DIMSD2\n70\n0\n9\n$DIMTOLJ\n70\n0\n9\n$DIMTZIN\n70\n8\n9\n$DIMALTZ\n70\n0\n9\n$DIMALTTZ\n70\n0\n9\n$DIMUPT\n70\n0\n9\n$DIMDEC\n70\n2\n9\n$DIMTDEC\n70\n2\n9\n$DIMALTU\n70\n2\n9\n$DIMALTTD\n70\n3\n9\n$DIMTXSTY\n7\nStandard\n9\n$DIMAUNIT\n70\n0\n9\n$DIMADEC\n70\n0\n9\n$DIMALTRND\n40\n0.0\n9\n$DIMAZIN\n70\n0\n9\n$DIMDSEP\n70\n44\n9\n$DIMATFIT\n70\n3\n9\n$DIMFRAC\n70\n0\n9\n$DIMLDRBLK\n1\n\n9\n$DIMLUNIT\n70\n2\n9\n$DIMLWD\n70\n-2\n9\n$DIMLWE\n70\n-2\n9\n$DIMTMOVE\n70\n0\n9\n$DIMFXL\n40\n1.0\n9\n$DIMFXLON\n70\n0\n9\n$DIMJOGANG\n40\n0.785398163397\n9\n$DIMTFILL\n70\n0\n9\n$DIMTFILLCLR\n70\n0\n9\n$DIMARCSYM\n70\n0\n9\n$DIMLTYPE\n6\n\n9\n$DIMLTEX1\n6\n\n9\n$DIMLTEX2\n6\n\n9\n$LUNITS\n70\n2\n9\n$LUPREC\n70\n4\n9\n$SKETCHINC\n40\n1.0\n9\n$FILLETRAD\n40\n10.0\n9\n$AUNITS\n70\n0\n9\n$AUPREC\n70\n2\n9\n$MENU\n1\n.\n9\n$ELEVATION\n40\n0.0\n9\n$PELEVATION\n40\n0.0\n9\n$THICKNESS\n40\n0.0\n9\n$LIMCHECK\n70\n0\n9\n$CHAMFERA\n40\n0.0\n9\n$CHAMFERB\n40\n0.0\n9\n$CHAMFERC\n40\n0.0\n9\n$CHAMFERD\n40\n0.0\n9\n$SKPOLY\n70\n0\n9\n$TDCREATE\n40\n2461398.9766319445\n9\n$TDUCREATE\n40\n2458532.153996898\n9\n$TDUPDATE\n40\n2461398.9766319445\n9\n$TDUUPDATE\n40\n2458532.1544311\n9\n$TDINDWG\n40\n0.0\n9\n$TDUSRTIMER\n40\n0.0\n9\n$USRTIMER\n70\n1\n9\n$ANGBASE\n50\n0.0\n9\n$ANGDIR\n70\n0\n9\n$PDMODE\n70\n0\n9\n$PDSIZE\n40\n0.0\n9\n$PLINEWID\n40\n0.0\n9\n$SPLFRAME\n70\n0\n9\n$SPLINETYPE\n70\n6\n9\n$SPLINESEGS\n70\n8\n9\n$HANDSEED\n5\n__HANDSEED__\n9\n$SURFTAB1\n70\n6\n9\n$SURFTAB2\n70\n6\n9\n$SURFTYPE\n70\n6\n9\n$SURFU\n70\n6\n9\n$SURFV\n70\n6\n9\n$UCSBASE\n2\n\n9\n$UCSNAME\n2\n\n9\n$UCSORG\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSXDIR\n10\n1.0\n20\n0.0\n30\n0.0\n9\n$UCSYDIR\n10\n0.0\n20\n1.0\n30\n0.0\n9\n$UCSORTHOREF\n2\n\n9\n$UCSORTHOVIEW\n70\n0\n9\n$UCSORGTOP\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGBOTTOM\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGLEFT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGRIGHT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGFRONT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$UCSORGBACK\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSBASE\n2\n\n9\n$PUCSNAME\n2\n\n9\n$PUCSORG\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSXDIR\n10\n1.0\n20\n0.0\n30\n0.0\n9\n$PUCSYDIR\n10\n0.0\n20\n1.0\n30\n0.0\n9\n$PUCSORTHOREF\n2\n\n9\n$PUCSORTHOVIEW\n70\n0\n9\n$PUCSORGTOP\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGBOTTOM\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGLEFT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGRIGHT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGFRONT\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PUCSORGBACK\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$USERI1\n70\n0\n9\n$USERI2\n70\n0\n9\n$USERI3\n70\n0\n9\n$USERI4\n70\n0\n9\n$USERI5\n70\n0\n9\n$USERR1\n40\n0.0\n9\n$USERR2\n40\n0.0\n9\n$USERR3\n40\n0.0\n9\n$USERR4\n40\n0.0\n9\n$USERR5\n40\n0.0\n9\n$WORLDVIEW\n70\n1\n9\n$SHADEDGE\n70\n3\n9\n$SHADEDIF\n70\n70\n9\n$TILEMODE\n70\n1\n9\n$MAXACTVP\n70\n64\n9\n$PINSBASE\n10\n0.0\n20\n0.0\n30\n0.0\n9\n$PLIMCHECK\n70\n0\n9\n$PEXTMIN\n10\n1e+20\n20\n1e+20\n30\n1e+20\n9\n$PEXTMAX\n10\n-1e+20\n20\n-1e+20\n30\n-1e+20\n9\n$PLIMMIN\n10\n0.0\n20\n0.0\n9\n$PLIMMAX\n10\n420.0\n20\n297.0\n9\n$UNITMODE\n70\n0\n9\n$VISRETAIN\n70\n1\n9\n$PLINEGEN\n70\n0\n9\n$PSLTSCALE\n70\n1\n9\n$TREEDEPTH\n70\n3020\n9\n$CMLSTYLE\n2\nStandard\n9\n$CMLJUST\n70\n0\n9\n$CMLSCALE\n40\n20.0\n9\n$PROXYGRAPHICS\n70\n1\n9\n$MEASUREMENT\n70\n1\n9\n$CELWEIGHT\n370\n-1\n9\n$ENDCAPS\n280\n0\n9\n$JOINSTYLE\n280\n0\n9\n$LWDISPLAY\n290\n0\n9\n$INSUNITS\n70\n6\n9\n$HYPERLINKBASE\n1\n\n9\n$STYLESHEET\n1\n\n9\n$XEDIT\n290\n1\n9\n$CEPSNTYPE\n380\n0\n9\n$PSTYLEMODE\n290\n1\n9\n$FINGERPRINTGUID\n2\n{11093BBF-320E-4689-A124-9956E9159D8D}\n9\n$VERSIONGUID\n2\n{24059D43-5358-4C3E-9F68-72C95C4C2F36}\n9\n$EXTNAMES\n290\n1\n9\n$PSVPSCALE\n40\n0.0\n9\n$OLESTARTUP\n290\n0\n9\n$SORTENTS\n280\n127\n9\n$INDEXCTL\n280\n0\n9\n$HIDETEXT\n280\n1\n9\n$XCLIPFRAME\n290\n1\n9\n$HALOGAP\n280\n0\n9\n$OBSCOLOR\n70\n257\n9\n$OBSLTYPE\n280\n0\n9\n$INTERSECTIONDISPLAY\n280\n0\n9\n$INTERSECTIONCOLOR\n70\n257\n9\n$DIMASSOC\n280\n2\n9\n$PROJECTNAME\n1\n\n9\n$CAMERADISPLAY\n290\n0\n9\n$LENSLENGTH\n40\n50.0\n9\n$CAMERAHEIGHT\n40\n0.0\n9\n$STEPSPERSEC\n40\n24.0\n9\n$STEPSIZE\n40\n100.0\n9\n$3DDWFPREC\n40\n2.0\n9\n$PSOLWIDTH\n40\n0.005\n9\n$PSOLHEIGHT\n40\n0.08\n9\n$LOFTANG1\n40\n1.570796326795\n9\n$LOFTANG2\n40\n1.570796326795\n9\n$LOFTMAG1\n40\n0.0\n9\n$LOFTMAG2\n40\n0.0\n9\n$LOFTPARAM\n70\n7\n9\n$LOFTNORMALS\n280\n1\n9\n$LATITUDE\n40\n37.795\n9\n$LONGITUDE\n40\n-122.394\n9\n$NORTHDIRECTION\n40\n0.0\n9\n$TIMEZONE\n70\n-8000\n9\n$LIGHTGLYPHDISPLAY\n280\n1\n9\n$TILEMODELIGHTSYNCH\n280\n1\n9\n$CMATERIAL\n347\n20\n9\n$SOLIDHIST\n280\n0\n9\n$SHOWHIST\n280\n1\n9\n$DWFFRAME\n280\n2\n9\n$DGNFRAME\n280\n2\n9\n$REALWORLDSCALE\n290\n1\n9\n$INTERFERECOLOR\n62\n256\n9\n$CSHADOW\n280\n0\n9\n$SHADOWPLANELOCATION\n40\n0.0\n0\nENDSEC\n0\nSECTION\n2\nCLASSES\n0\nCLASS\n1\nACDBDICTIONARYWDFLT\n2\nAcDbDictionaryWithDefault\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nSUN\n2\nAcDbSun\n3\nSCENEOE\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nVISUALSTYLE\n2\nAcDbVisualStyle\n3\nObjectDBX Classes\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMATERIAL\n2\nAcDbMaterial\n3\nObjectDBX Classes\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nSCALE\n2\nAcDbScale\n3\nObjectDBX Classes\n90\n1153\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nTABLESTYLE\n2\nAcDbTableStyle\n3\nObjectDBX Classes\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMLEADERSTYLE\n2\nAcDbMLeaderStyle\n3\nACDB_MLEADERSTYLE_CLASS\n90\n4095\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nDICTIONARYVAR\n2\nAcDbDictionaryVar\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nCELLSTYLEMAP\n2\nAcDbCellStyleMap\n3\nObjectDBX Classes\n90\n1152\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nMENTALRAYRENDERSETTINGS\n2\nAcDbMentalRayRenderSettings\n3\nSCENEOE\n90\n1024\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBDETAILVIEWSTYLE\n2\nAcDbDetailViewStyle\n3\nObjectDBX Classes\n90\n1025\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBSECTIONVIEWSTYLE\n2\nAcDbSectionViewStyle\n3\nObjectDBX Classes\n90\n1025\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nRASTERVARIABLES\n2\nAcDbRasterVariables\n3\nISM\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nLAYOUT\n2\nAcDbLayout\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nCLASS\n1\nACDBPLACEHOLDER\n2\nAcDbPlaceHolder\n3\nObjectDBX Classes\n90\n0\n91\n0\n280\n0\n281\n0\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nVPORT\n5\n8\n330\n0\n100\nAcDbSymbolTable\n70\n1\n0\nVPORT\n5\n23\n330\n8\n100\nAcDbSymbolTableRecord\n100\nAcDbViewportTableRecord\n2\n*Active\n70\n0\n10\n0.0\n20\n0.0\n11\n1.0\n21\n1.0\n12\n0.0\n22\n0.0\n13\n0.0\n23\n0.0\n14\n0.5\n24\n0.5\n15\n0.5\n25\n0.5\n16\n0.0\n26\n0.0\n36\n1.0\n17\n0.0\n27\n0.0\n37\n0.0\n40\n1000.0\n41\n1.34\n42\n50.0\n43\n0.0\n44\n0.0\n50\n0.0\n51\n0.0\n71\n0\n72\n1000\n73\n1\n74\n3\n75\n0\n76\n0\n77\n0\n78\n0\n281\n0\n65\n0\n146\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLTYPE\n5\n2\n330\n0\n100\nAcDbSymbolTable\n70\n3\n0\nLTYPE\n5\n24\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nByBlock\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nLTYPE\n5\n25\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nByLayer\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nLTYPE\n5\n26\n330\n2\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nContinuous\n70\n0\n3\n\n72\n65\n73\n0\n40\n0.0\n0\nENDTAB\n0\nTABLE\n2\nLAYER\n5\n1\n330\n0\n100\nAcDbSymbolTable\n70\n__LAYERCOUNT__\n0\nLAYER\n5\n27\n330\n1\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n2\n0\n70\n0\n62\n7\n6\nContinuous\n370\n-3\n390\n13\n347\n21\n0\nLAYER\n5\n28\n330\n1\n100\nAcDbSymbolTableRecord\n100\nAcDbLayerTableRecord\n2\nDefpoints\n70\n0\n62\n7\n6\nContinuous\n290\n0\n370\n-3\n390\n13\n347\n21\n@@LAYER_RECORDS@@\n0\nENDTAB\n0\nTABLE\n2\nSTYLE\n5\n5\n330\n0\n100\nAcDbSymbolTable\n70\n__STYLECOUNT__\n0\nSTYLE\n5\n29\n330\n5\n100\nAcDbSymbolTableRecord\n100\nAcDbTextStyleTableRecord\n2\nStandard\n70\n0\n40\n0.0\n41\n1.0\n50\n0.0\n71\n0\n42\n2.5\n3\ntxt\n4\n\n@@STYLE_RECORDS@@\n0\nENDTAB\n0\nTABLE\n2\nVIEW\n5\n7\n330\n0\n100\nAcDbSymbolTable\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nUCS\n5\n6\n330\n0\n100\nAcDbSymbolTable\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nAPPID\n5\n3\n330\n0\n100\nAcDbSymbolTable\n70\n3\n0\nAPPID\n5\n2A\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nACAD\n70\n0\n0\nAPPID\n5\n2F\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nHATCHBACKGROUNDCOLOR\n70\n0\n0\nAPPID\n5\n30\n330\n3\n100\nAcDbSymbolTableRecord\n100\nAcDbRegAppTableRecord\n2\nEZDXF\n70\n0\n0\nENDTAB\n0\nTABLE\n2\nDIMSTYLE\n5\n4\n330\n0\n100\nAcDbSymbolTable\n70\n1\n100\nAcDbDimStyleTable\n0\nDIMSTYLE\n105\n2B\n330\n4\n100\nAcDbSymbolTableRecord\n100\nAcDbDimStyleTableRecord\n2\nStandard\n70\n0\n40\n1.0\n41\n2.5\n42\n0.625\n43\n3.75\n44\n1.25\n45\n0.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n2.5\n140\n2.5\n141\n2.5\n142\n0.0\n143\n0.03937007874\n144\n1.0\n145\n0.0\n146\n1.0\n147\n0.625\n148\n0.0\n69\n0\n70\n0\n71\n0\n72\n0\n73\n0\n74\n0\n75\n0\n76\n0\n77\n1\n78\n8\n79\n3\n170\n0\n171\n3\n172\n1\n173\n0\n174\n0\n175\n0\n176\n0\n177\n0\n178\n0\n179\n2\n271\n2\n272\n2\n273\n2\n274\n3\n275\n0\n276\n0\n277\n2\n278\n44\n279\n0\n280\n0\n281\n0\n282\n0\n283\n0\n284\n8\n285\n0\n286\n0\n288\n0\n289\n3\n290\n0\n371\n-2\n372\n-2\n0\nENDTAB\n0\nTABLE\n2\nBLOCK_RECORD\n5\n9\n330\n0\n100\nAcDbSymbolTable\n70\n__BLOCKRECCOUNT__\n0\nBLOCK_RECORD\n5\n17\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n2\n*Model_Space\n340\n1A\n70\n0\n280\n1\n281\n0\n0\nBLOCK_RECORD\n5\n1B\n330\n9\n100\nAcDbSymbolTableRecord\n100\nAcDbBlockTableRecord\n2\n*Paper_Space\n340\n1E\n70\n0\n280\n1\n281\n0\n@@BLOCK_RECORDS@@\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n5\n18\n330\n17\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockBegin\n2\n*Model_Space\n70\n0\n10\n0.0\n20\n0.0\n30\n0.0\n3\n*Model_Space\n1\n\n0\nENDBLK\n5\n19\n330\n17\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockEnd\n0\nBLOCK\n5\n1C\n330\n1B\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockBegin\n2\n*Paper_Space\n70\n0\n10\n0.0\n20\n0.0\n30\n0.0\n3\n*Paper_Space\n1\n\n0\nENDBLK\n5\n1D\n330\n1B\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockEnd\n@@BLOCK_DEFS@@\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n@@ENTITIES@@\n0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n0\nDICTIONARY\n5\nA\n330\n0\n100\nAcDbDictionary\n281\n1\n3\nACAD_COLOR\n350\nB\n3\nACAD_GROUP\n350\nC\n3\nACAD_LAYOUT\n350\nD\n3\nACAD_MATERIAL\n350\nE\n3\nACAD_MLEADERSTYLE\n350\nF\n3\nACAD_MLINESTYLE\n350\n10\n3\nACAD_PLOTSETTINGS\n350\n11\n3\nACAD_PLOTSTYLENAME\n350\n12\n3\nACAD_SCALELIST\n350\n14\n3\nACAD_TABLESTYLE\n350\n15\n3\nACAD_VISUALSTYLE\n350\n16\n3\nEZDXF_META\n350\n2D\n0\nDICTIONARY\n5\nB\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\nC\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\nD\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nModel\n350\n1A\n3\nLayout1\n350\n1E\n0\nDICTIONARY\n5\nE\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nByBlock\n350\n1F\n3\nByLayer\n350\n20\n3\nGlobal\n350\n21\n0\nDICTIONARY\n5\nF\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nStandard\n350\n2C\n0\nDICTIONARY\n5\n10\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nStandard\n350\n22\n0\nDICTIONARY\n5\n11\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nACDBDICTIONARYWDFLT\n5\n12\n330\nA\n100\nAcDbDictionary\n281\n1\n3\nNormal\n350\n13\n100\nAcDbDictionaryWithDefault\n340\n13\n0\nACDBPLACEHOLDER\n5\n13\n330\n12\n0\nDICTIONARY\n5\n14\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\n15\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nDICTIONARY\n5\n16\n330\nA\n100\nAcDbDictionary\n281\n1\n0\nLAYOUT\n5\n1A\n330\nD\n100\nAcDbPlotSettings\n1\n\n4\nA3\n6\n\n40\n7.5\n41\n20.0\n42\n7.5\n43\n20.0\n44\n420.0\n45\n297.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n0.0\n140\n0.0\n141\n0.0\n142\n1.0\n143\n1.0\n70\n1024\n72\n1\n73\n0\n74\n5\n7\n\n75\n16\n76\n0\n77\n2\n78\n300\n147\n1.0\n148\n0.0\n149\n0.0\n100\nAcDbLayout\n1\nModel\n70\n1\n71\n0\n10\n0.0\n20\n0.0\n11\n420.0\n21\n297.0\n12\n0.0\n22\n0.0\n32\n0.0\n14\n1e+20\n24\n1e+20\n34\n1e+20\n15\n-1e+20\n25\n-1e+20\n35\n-1e+20\n146\n0.0\n13\n0.0\n23\n0.0\n33\n0.0\n16\n1.0\n26\n0.0\n36\n0.0\n17\n0.0\n27\n1.0\n37\n0.0\n76\n1\n330\n17\n0\nLAYOUT\n5\n1E\n330\nD\n100\nAcDbPlotSettings\n1\n\n4\nA3\n6\n\n40\n7.5\n41\n20.0\n42\n7.5\n43\n20.0\n44\n420.0\n45\n297.0\n46\n0.0\n47\n0.0\n48\n0.0\n49\n0.0\n140\n0.0\n141\n0.0\n142\n1.0\n143\n1.0\n70\n0\n72\n1\n73\n0\n74\n5\n7\n\n75\n16\n76\n0\n77\n2\n78\n300\n147\n1.0\n148\n0.0\n149\n0.0\n100\nAcDbLayout\n1\nLayout1\n70\n1\n71\n1\n10\n0.0\n20\n0.0\n11\n420.0\n21\n297.0\n12\n0.0\n22\n0.0\n32\n0.0\n14\n1e+20\n24\n1e+20\n34\n1e+20\n15\n-1e+20\n25\n-1e+20\n35\n-1e+20\n146\n0.0\n13\n0.0\n23\n0.0\n33\n0.0\n16\n1.0\n26\n0.0\n36\n0.0\n17\n0.0\n27\n1.0\n37\n0.0\n76\n1\n330\n1B\n0\nMATERIAL\n5\n1F\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nByBlock\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMATERIAL\n5\n20\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nByLayer\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMATERIAL\n5\n21\n102\n{ACAD_REACTORS\n330\nE\n102\n}\n330\nE\n100\nAcDbMaterial\n1\nGlobal\n2\n\n70\n0\n40\n1.0\n71\n1\n41\n1.0\n91\n-1023410177\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n44\n0.5\n73\n0\n45\n1.0\n46\n1.0\n77\n1\n4\n\n78\n1\n79\n1\n170\n1\n48\n1.0\n171\n1\n6\n\n172\n1\n173\n1\n174\n1\n140\n1.0\n141\n1.0\n175\n1\n7\n\n176\n1\n177\n1\n178\n1\n143\n1.0\n179\n1\n8\n\n270\n1\n271\n1\n272\n1\n145\n1.0\n146\n1.0\n273\n1\n9\n\n274\n1\n275\n1\n276\n1\n42\n1.0\n72\n1\n3\n\n73\n1\n74\n1\n75\n1\n94\n63\n0\nMLINESTYLE\n5\n22\n102\n{ACAD_REACTORS\n330\n10\n102\n}\n330\n10\n100\nAcDbMlineStyle\n2\nStandard\n70\n0\n3\n\n62\n256\n51\n90.0\n52\n90.0\n71\n2\n49\n0.5\n62\n256\n6\nBYLAYER\n49\n-0.5\n62\n256\n6\nBYLAYER\n0\nMLEADERSTYLE\n5\n2C\n102\n{ACAD_REACTORS\n330\nF\n102\n}\n330\nF\n100\nAcDbMLeaderStyle\n179\n2\n170\n2\n171\n1\n172\n0\n90\n2\n40\n0.0\n41\n0.0\n173\n1\n91\n-1056964608\n92\n-2\n290\n1\n42\n2.0\n291\n1\n43\n8.0\n3\nStandard\n44\n4.0\n300\n\n342\n29\n174\n1\n175\n1\n176\n0\n178\n1\n93\n-1056964608\n45\n4.0\n292\n0\n297\n0\n46\n4.0\n94\n-1056964608\n47\n1.0\n49\n1.0\n140\n1.0\n294\n1\n141\n0.0\n177\n0\n142\n1.0\n295\n0\n296\n0\n143\n3.75\n271\n0\n272\n9\n273\n9\n0\nDICTIONARY\n5\n2D\n330\nA\n100\nAcDbDictionary\n280\n1\n281\n1\n3\nCREATED_BY_EZDXF\n350\n2E\n3\nWRITTEN_BY_EZDXF\n350\n31\n0\nDICTIONARYVAR\n5\n2E\n330\n2D\n100\nDictionaryVariables\n280\n0\n1\n1.4.5 @ 2026-12-23T14:26:21.659473+00:00\n0\nDICTIONARYVAR\n5\n31\n330\n2D\n100\nDictionaryVariables\n280\n0\n1\n1.4.5 @ 2026-12-23T14:26:21.660197+00:00\n0\nENDSEC\n0\nEOF\n";

  function dxfLayerDefs() {
    var defs = [];
    defs.push({ name: NUMBER_STYLE.layer, aci: NUMBER_STYLE.aci, tc: NUMBER_STYLE.trueColor });
    defs.push({ name: TEXT_STYLE.layer, aci: TEXT_STYLE.aci, tc: TEXT_STYLE.trueColor });
    var order = ['link', 'drain', 'est-poly', 'new-poly'];
    for (var i = 0; i < order.length; i++) {
      var st = LINE_STYLES[order[i]];
      defs.push({ name: st.layer, aci: st.aci, tc: null });
    }
    for (var s = 0; s < Symbols.SYMBOLS.length; s++) {
      var sym = Symbols.SYMBOLS[s];
      defs.push({ name: sym.layer, aci: sym.aci, tc: null });
    }
    return defs;
  }
  function dxfTemplateReplace(tpl, marker, value) {
    return tpl.split(marker).join(value);
  }
  function buildDXF() {
    var hnext = 0x100;
    function nh() { return (hnext++).toString(16).toUpperCase(); }
    function p(c, v) { return String(c).padStart(3, ' ') + '\n' + String(v) + '\n'; }
    function nf(v) {
      if (!isFinite(v)) return '0';
      var r = Math.round(v * 1e6) / 1e6;
      if (r === 0) return '0';
      return String(r);
    }
    function oneLine(s) { return String(s == null ? '' : s).replace(/[\r\n]+/g, ' '); }

    var layers = dxfLayerDefs();
    var layerRec = '';
    for (var i = 0; i < layers.length; i++) {
      var L = layers[i];
      layerRec += p(0, 'LAYER') + p(5, nh()) + p(330, '1') +
        p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbLayerTableRecord') +
        p(2, L.name) + p(70, 0) + p(62, L.aci);
      if (L.tc != null) layerRec += p(420, L.tc);
      layerRec += p(6, 'Continuous') + p(370, -3) + p(390, '13') + p(347, '21');
    }

    var styleRec = p(0, 'STYLE') + p(5, nh()) + p(330, '5') +
      p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbTextStyleTableRecord') +
      p(2, '배수설비') + p(70, 0) + p(40, 0.0) + p(41, 1.0) + p(50, 0.0) +
      p(71, 0) + p(42, TEXT_STYLE.size) + p(3, 'H2HDRM.TTF') + p(4, '');

    // blocks: block record + block definition for all symbols
    var blockRecs = '';
    var blockDefs = '';
    for (var s = 0; s < Symbols.SYMBOLS.length; s++) {
      var sym = Symbols.SYMBOLS[s];
      var bname = sym.block || sym.layer;
      var brecH = nh();
      blockRecs += p(0, 'BLOCK_RECORD') + p(5, brecH) + p(330, '9') +
        p(100, 'AcDbSymbolTableRecord') + p(100, 'AcDbBlockTableRecord') +
        p(2, bname) + p(340, '0') + p(70, 0) + p(280, 1) + p(281, 0);
      blockDefs += p(0, 'BLOCK') + p(5, nh()) + p(330, brecH) +
        p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbBlockBegin') +
        p(2, bname) + p(70, 0) + p(10, 0) + p(20, 0) + p(30, 0) +
        p(3, bname) + p(1, '');
      var prims = Symbols.dxfBlockPrims(sym.id);
      for (var bi = 0; bi < prims.length; bi++) {
        var pr = prims[bi];
        if (pr.t === 'circle') {
          blockDefs += p(0, 'CIRCLE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbCircle') +
            p(10, nf(pr.cx)) + p(20, nf(pr.cy)) + p(30, 0) + p(40, nf(pr.r));
        } else if (pr.t === 'line') {
          blockDefs += p(0, 'LINE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbLine') +
            p(10, nf(pr.x1)) + p(20, nf(pr.y1)) + p(30, 0) +
            p(11, nf(pr.x2)) + p(21, nf(pr.y2)) + p(31, 0);
        } else if (pr.t === 'poly') {
          blockDefs += p(0, 'LWPOLYLINE') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbPolyline') +
            p(90, pr.pts.length) + p(70, pr.closed ? 1 : 0);
          if (pr.w) blockDefs += p(43, nf(pr.w));
          for (var vi = 0; vi < pr.pts.length; vi++) {
            blockDefs += p(10, nf(pr.pts[vi][0])) + p(20, nf(pr.pts[vi][1]));
          }
        } else if (pr.t === 'arc') {
          blockDefs += p(0, 'ARC') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbCircle') +
            p(10, nf(pr.cx)) + p(20, nf(pr.cy)) + p(30, 0) + p(40, nf(pr.r)) +
            p(100, 'AcDbArc') + p(50, nf(pr.a0)) + p(51, nf(pr.a1));
        } else if (pr.t === 'hatch' || pr.t === 'hatchpat') {
          var isPat = pr.t === 'hatchpat';
          var hx = p(0, 'HATCH') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbHatch') +
            p(10, 0) + p(20, 0) + p(30, 0) + p(210, 0) + p(220, 0) + p(230, 1) +
            p(2, isPat ? pr.pattern : 'SOLID') + p(70, isPat ? 0 : 1) + p(71, 0) + p(91, pr.paths.length);
          for (var hi = 0; hi < pr.paths.length; hi++) {
            var hpath = pr.paths[hi];
            hx += p(92, 7) + p(72, 1) + p(73, 1) + p(93, hpath.length);
            for (var hj = 0; hj < hpath.length; hj++) {
              hx += p(10, nf(hpath[hj][0])) + p(20, nf(hpath[hj][1])) + p(42, nf(hpath[hj][2] || 0));
            }
            hx += p(97, 0);
          }
          hx += p(75, 0) + p(76, 1);
          if (isPat) {
            hx += p(52, nf(pr.angle)) + p(41, nf(pr.scale)) + p(77, 0) + p(78, pr.lines.length);
            for (var hl = 0; hl < pr.lines.length; hl++) {
              var ln = pr.lines[hl];
              hx += p(53, nf(ln.angle)) + p(43, nf(ln.base[0])) + p(44, nf(ln.base[1])) +
                p(45, nf(ln.offset[0])) + p(46, nf(ln.offset[1])) + p(79, 0);
            }
          }
          hx += p(47, nf(pr.pxsize || 0.0025)) + p(98, 1) + p(10, nf(pr.seed ? pr.seed[0] : 0)) + p(20, nf(pr.seed ? pr.seed[1] : 0));
          blockDefs += hx;
        } else if (pr.t === 'solid') {
          // v26: 대문 안쪽 까만 정사각형 — SOLID 4점은 둘레 순서 0-1-3-2 (Z자)로 넣어야 사각형으로 채워진다
          var sp = pr.pts;
          var order4 = sp.length >= 4 ? [sp[0], sp[1], sp[3], sp[2]] : sp;
          blockDefs += p(0, 'SOLID') + p(5, nh()) + p(330, brecH) +
            p(100, 'AcDbEntity') + p(8, '0') + p(62, 7) + p(100, 'AcDbTrace');
          var codes = ['10', '11', '12', '13'];
          for (var si = 0; si < order4.length && si < 4; si++) {
            blockDefs += p(codes[si], nf(order4[si][0])) +
              p(String(parseInt(codes[si], 10) + 10), nf(order4[si][1])) + p(String(parseInt(codes[si], 10) + 20), 0);
          }
        }
      }
      blockDefs += p(0, 'ENDBLK') + p(5, nh()) + p(330, brecH) +
        p(100, 'AcDbEntity') + p(8, '0') + p(100, 'AcDbBlockEnd');
    }

    // entities for annotations on current page (CAD y-up: cadY = pageH - y)
    var ents = '';
    var pageAnns = annotations.filter(function (a) { return a.page === pageNum; });
    for (var k = 0; k < pageAnns.length; k++) {
      var a = pageAnns[k];
      if (a.type === 'symbol') {
        var sym = symById(a.sym);
        if (!sym) continue;
        var rotDeg = (-(a.rot || 0) * 180 / Math.PI) % 360;
        if (rotDeg < 0) rotDeg += 360;
        ents += p(0, 'INSERT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, sym.layer) + p(100, 'AcDbBlockReference') +
          p(2, sym.block || sym.layer) + p(10, nf(a.cx)) + p(20, nf(pageH - a.cy)) + p(30, 0) +
          p(50, nf(rotDeg));
      } else if (a.type === 'polyline' || a.type === 'pen') {
        var kind = a.kind || (a.type === 'pen' ? 'est-pen' : 'est-poly');
        var st = lineStyle(kind) || lineStyle('est-poly');
        var pts;
        if (a.type === 'polyline') {
          pts = effectivePts(a);
        } else {
          var tol = Math.max((a.width || 0.3) * 0.1, 0.05);
          pts = simplifyPts(a.pts, tol);
          if (pts.length === 1) pts = [pts[0], [pts[0][0] + 0.02, pts[0][1] + 0.02]];
        }
        if (!pts.length) continue;
        var lwClosed = (a.type === 'polyline' && a.closed && pts.length >= 2) ? 1 : 0;
        ents += p(0, 'LWPOLYLINE') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, st.layer) + p(100, 'AcDbPolyline') +
          p(90, pts.length) + p(70, lwClosed) + p(43, nf(st.dxfWidth));
        for (var pi = 0; pi < pts.length; pi++) {
          ents += p(10, nf(pts[pi][0])) + p(20, nf(pageH - pts[pi][1]));
        }
      } else if (a.type === 'number') {
        // 모든 글자: 중앙 중심(MIDDLE_CENTER) — halign=1, valign=2, 정렬점 11/21 = (x, pageH-y)
        var bx = a.x, by = pageH - a.y;
        ents += p(0, 'TEXT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, NUMBER_STYLE.layer) + p(420, NUMBER_STYLE.trueColor) +
          p(100, 'AcDbText') + p(10, nf(bx)) + p(20, nf(by)) + p(30, 0) +
          p(40, nf(NUMBER_STYLE.size)) + p(1, oneLine(a.text)) + p(7, '배수설비') +
          p(72, 1) + p(11, nf(bx)) + p(21, nf(by)) + p(31, 0) +
          p(100, 'AcDbText') + p(73, 2);
      } else if (a.type === 'text') {
        var tx = a.x, ty = pageH - a.y;
        ents += p(0, 'TEXT') + p(5, nh()) + p(330, '17') +
          p(100, 'AcDbEntity') + p(8, TEXT_STYLE.layer) + p(420, TEXT_STYLE.trueColor) +
          p(100, 'AcDbText') + p(10, nf(tx)) + p(20, nf(ty)) + p(30, 0) +
          p(40, nf(TEXT_STYLE.size)) + p(1, oneLine(a.text)) + p(7, '배수설비') +
          p(72, 1) + p(11, nf(tx)) + p(21, nf(ty)) + p(31, 0) +
          p(100, 'AcDbText') + p(73, 2);
      }
    }

    var hseed = (hnext + 1).toString(16).toUpperCase();
    var out = DXF_TEMPLATE;
    out = dxfTemplateReplace(out, '__HANDSEED__', hseed);
    out = dxfTemplateReplace(out, '__EXTMAX_X__', nf(pageW));
    out = dxfTemplateReplace(out, '__EXTMAX_Y__', nf(pageH));
    out = dxfTemplateReplace(out, '__LAYERCOUNT__', String(2 + layers.length));
    out = dxfTemplateReplace(out, '__STYLECOUNT__', '2');
    out = dxfTemplateReplace(out, '__BLOCKRECCOUNT__', String(2 + Symbols.SYMBOLS.length));
    out = dxfTemplateReplace(out, '@@LAYER_RECORDS@@\n', layerRec);
    out = dxfTemplateReplace(out, '@@STYLE_RECORDS@@\n', styleRec);
    out = dxfTemplateReplace(out, '@@BLOCK_RECORDS@@\n', blockRecs);
    out = dxfTemplateReplace(out, '@@BLOCK_DEFS@@\n', blockDefs);
    out = dxfTemplateReplace(out, '@@ENTITIES@@\n', ents);
    return out;
  }

  function exportDxf() {
    if (!pdfJsDoc) return;
    setBusy(true, 'DXF 저장 중…');
    try {
      var dxf = buildDXF();
      var blob = new Blob([dxf], { type: 'application/dxf' });
      var fname = exportFileNames(timestampName()).dxf;
      downloadBlob(blob, fname);
      toast('DXF 저장 완료');
    } catch (err) {
      console.error(err);
      showInfo('저장 실패', 'DXF로 저장하지 못했어요: ' + (err && err.message ? err.message : err));
    } finally {
      setBusy(false);
    }
  }

  // ── 작업일보 (v8) — 전체 화면 엑셀형 입력표 ─────────────────────────────
  //  · 고정 설정 4개(조사자/조사일자/처리구역/처리분구)는 설정 모달 + CSV, 표에는 표시 안 함
  //  · 표 행: 일련번호·도엽번호·동/리·지번·도로명 주소·조사일자·상호/세대주·1~14·(+행 추가)·받이 3종
  //  · 선택값 앞 번호(1. 등) 제거 저장/표시/CSV · 완료 열 색 + 같은 행 탭 복사(0.5초 꾹 = 편집)
  // v12: 작업일보를 PDF 파일별로 분리 저장 (마킹 storageKey()와 같은 키 규칙)
  //  · 기존 전역 v1 데이터는 처음 연 PDF의 v2 키로 1회만 안전 이관 (원본 v1은 백업으로 그대로 유지)
  var WL_STORAGE_KEY = 'pdfmark:worklog:v1';
  var WL_MIGRATED_KEY = 'pdfmark:worklog:v1_migrated';
  // v14: 상단 [자동] ↔ [수동] 토글 — 심볼·글자 → 작업일보 자동입력 ON/OFF
  //  · localStorage pdfmark:autoFill:v1 ('auto' 기본 | 'manual')
  //  · 수동일 때는 자동입력을 건너뛰고 이미 저장된 작업일보 값은 절대 지우지 않는다.
  var AUTO_FILL_KEY = 'pdfmark:autoFill:v1';
  var autoFillMode = 'auto';
  try { var afSaved = localStorage.getItem(AUTO_FILL_KEY); if (afSaved === 'manual' || afSaved === 'auto') autoFillMode = afSaved; } catch (e) {}
  function autoFillOn() { return autoFillMode !== 'manual'; }
  function applyAutoFillUi() {
    if (!autoFillBtn) return;
    var on = autoFillOn();
    if (autoFillBtnLabel) autoFillBtnLabel.textContent = on ? '자동' : '수동';
    autoFillBtn.classList.toggle('is-auto', on);
    autoFillBtn.classList.toggle('is-manual', !on);
    autoFillBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    autoFillBtn.title = on ? '자동 입력 ON (심볼 → 작업일보)' : '수동 모드 (심볼 자동 입력 안 함)';
  }
  function setAutoFillMode(mode) {
    var next = (mode === 'manual') ? 'manual' : 'auto';
    if (next === autoFillMode) return;
    autoFillMode = next;
    try { localStorage.setItem(AUTO_FILL_KEY, autoFillMode); } catch (e) {}
    applyAutoFillUi();
    if (autoFillOn()) {
      // 다시 자동으로 켜면 지금까지 찍어 둔 심볼·글자를 작업일보에 반영(직접 고친 칸은 유지)
      if (wl) { wlLinkNumbering(); wlAutoFillAll(); if (worklogOpen) renderWorklog(); }
    } else if (worklogOpen) {
      renderWorklog();
    }
    toast(autoFillOn() ? '자동 입력 ON (심볼 → 작업일보)' : '수동 모드 (심볼 자동 입력 안 함)');
    vibrate(8);
  }
  if (autoFillBtn) autoFillBtn.addEventListener('click', function () { setAutoFillMode(autoFillOn() ? 'manual' : 'auto'); });
  applyAutoFillUi();
  function wlStorageKey() {
    if (!pdfName) return '';
    return 'pdfmark:worklog:v2|' + pdfName + '|' + pdfSize;
  }
  var WL_MIN_COLS = 5;
  var WL_RECV_MATS = ['콘크리트', 'PE', 'PVC', '주철', '벽돌', '기타'];
  var WL_RECV_STATES = ['양호', '보통', '불량'];
  var WL_ROWS = [
    { key: 'serial', label: '일련번호', hint: '넘버링연동', type: 'text' },
    { key: 'mapNo', label: '도엽번호', type: 'text', hd: 'mapNo' },
    { key: 'dongri', label: '동/리', type: 'text' },
    { key: 'jibun', label: '지번', type: 'text' },
    { key: 'roadAddr', label: '도로명 주소', type: 'text', hd: 'roadAddr' },
    { key: 'surveyDate', label: '조사일자', type: 'text', hd: 'surveyDate', isDate: true },
    { key: 'owner', label: '상호/세대주', type: 'text' },
    { key: 'building', label: '1.건물', type: 'choice', options: ['1.한옥', '2.양옥', '3.상가', '4.공동주택', '6.빌딩', '7.조립식', '8.공공시설', '9.공장', '기타(내용)'], other: true },
    { key: 'residence', label: '2.주거현황', type: 'special', kind: 'residence' },
    { key: 'toilet', label: '3.화장실', hint: '다중선택 가능', type: 'multi', options: ['1.수세', '2.수거', '3.병용', '4.수세(직)', '5.병용(직)', '6.이동식'] },
    { key: 'septic', label: '4.정화조', type: 'special', kind: 'septic', options: ['1.단독', '2.공동', '3.공용', '4.직투입'] },
    { key: 'indoor', label: '5.옥내', hint: '다중선택 가능', type: 'multi', options: ['1.콘크', '2.흙', '3.잔디', '4.블록', '5.벽돌', '6.돌', '7.자갈', '8.ASP', '9.대리석'] },
    { key: 'paving', label: '6.포장종류', type: 'choice', options: ['1.ASP', "2.CON'C", '3.비포장', '4.블록', '기타(내용)'], other: true },
    { key: 'roadWidth', label: '7.인접도로폭', type: 'special', kind: 'roadWidth', options: ['1.양호', '2.보통', '3.불량'] },
    { key: 'indoorDrain', label: '8.옥내배수', type: 'choice', options: ['1.분류', '2.합류', '기타(내용)'], other: true },
    { key: 'pipeKind', label: '9.배수방식', csvLabel: '9.관거기능상종류', type: 'choice', options: ['1.합류', '2.오수', '3.우수'] },
    { key: 'gate', label: '10.대문', type: 'choice', options: ['유', '무'] },
    { key: 'yardTap', label: '11.마당수도', type: 'choice', options: ['1.유', '2.무'] },
    { key: 'eaves', label: '12.처마설치', csvLabel: '12.처마(차양막)설치', type: 'choice', options: ['1.유', '2.무'] },
    { key: 'notes', label: '13.비고', hint: '다중선택 가능', type: 'multi', options: ['1.지하배수펌프', '2.자체처리시설', '3.옥내정화조', '4.저지대-(M)', '5.오수받이(원형)', '6.오수받이(사각)', '7.공가', '8.폐가', '9.철거'] },
    { key: 'special', label: '14.특이사항', type: 'text' },
    { key: 'oseu', label: '오수받이', type: 'recv' },
    { key: 'jipseu', label: '집수받이', type: 'recv' },
    { key: 'usu', label: '우수받이', type: 'recv' }
  ];
  var WL_ROW_MAP = {};
  WL_ROWS.forEach(function (r) { WL_ROW_MAP[r.key] = r; });
  var WL_NOTE_OPTS = (WL_ROW_MAP.notes ? WL_ROW_MAP.notes.options : []).map(function (o) { return String(o).replace(/^\d+\.\s*/, ''); });
  // v11: 글자 → 작업일보 자동 입력 제외 목록
  //  · '부속'이 들어간 글자(HT-002부속, 부속)는 13.비고·14.특이사항 어디에도 넣지 않는다.
  //  · 정확히 일치하는 아래 7개 글자도 제외한다(창고·VH·컨테이너·추정관로·자연방류·자연배수·자연수로).
  var WL_TEXT_EXCLUDE_EXACT = ['창고', 'VH', '컨테이너', '추정관로', '자연방류', '자연배수', '자연수로'];
  function wlIsExcludedText(t) {
    var s = String(t == null ? '' : t).trim();
    if (!s) return true;
    if (s.indexOf('부속') >= 0) return true;
    if (WL_TEXT_EXCLUDE_EXACT.indexOf(s) >= 0) return true;
    var ns = wlStripNum(s).trim();
    if (WL_TEXT_EXCLUDE_EXACT.indexOf(ns) >= 0) return true;
    return false;
  }
  var wl = null;
  var wlLastSurveyDate = '';
  var wlModalState = null;
  var wlModalCommit = null;
  var wlModalClearFn = null;
  // v8: 같은 행 탭 복사 / 0.5초 꾹 편집
  var wlCopy = null;
  var wlPress = null;
  var wlSuppressClickUntil = 0;
  var wlEditingDone = null;
  // v9: 추가 행 삭제 (1초 꾹) / 작업일보 자동 입력
  var wlRowPress = null;
  var wlPendingDelKey = null;
  var wlPendingDelCi = -1;   // v22: 빈 열 삭제 확인 대기 열 index
  // v24: 도엽번호 우측 화살표 — 동/리·지번 접기/펼치기 (불러올 때 기본 접힘)
  var wlDongriOpen = false;
  var WL_FOLD_KEYS = ['dongri', 'jibun'];
  // v24: 도로명 주소 공백 정리 — newline/여러 공백을 한 칸으로, 앞뒤 공백 제거
  function normalizeRoadAddr(v) {
    return String(v == null ? '' : v).replace(/[\s\u00A0]+/g, ' ').trim();
  }
  // v24: 도로명 주소 표시용 — 첫 공백(거리명 ↔ 번호)에서 두 줄로 나눈다 (예: '도경로지촌1길 107' → '도경로지촌1길\n107')
  function wlRoadAddrDisplay(v) {
    var s = normalizeRoadAddr(v);
    if (!s) return '';
    var i = s.search(/\s/);
    if (i < 0) return s;
    return s.slice(0, i) + '\n' + s.slice(i + 1);
  }
  // v24: 도로명 주소 2줄 칸 높이 맞춤 (기본 30px, 내용이 넘치면 늘림 · 스크롤바 없음)
  function wlRoadAutoSize(el) {
    if (!el) return;
    el.style.height = '30px';
    var h = el.scrollHeight;
    if (h > 30) el.style.height = Math.min(h, 60) + 'px';
  }
  function applyWorklogDongriFold() {
    if (!wlTable) return;
    WL_FOLD_KEYS.forEach(function (k) {
      var tr = wlTable.querySelector('tr[data-key="' + k + '"]');
      if (tr) tr.hidden = !wlDongriOpen;
    });
    var btn = wlTable.querySelector('th.wl-rowlabel .wl-fold-btn');
    if (btn) {
      btn.dataset.state = wlDongriOpen ? 'open' : 'closed';
      btn.setAttribute('aria-expanded', wlDongriOpen ? 'true' : 'false');
      btn.setAttribute('aria-label', wlDongriOpen ? '동/리·지번 접기' : '동/리·지번 펼치기');
      btn.title = wlDongriOpen ? '동/리·지번 접기' : '동/리·지번 펼치기';
    }
  }

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function wlStripNum(s) { return String(s == null ? '' : s).replace(/^\d+\.\s*/, ''); }
  function wlToday() {
    var d = new Date();
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  function wlDefaultHeader() {
    return { inspector: 'HT', area: '', district: '', mapNo: '', roadAddr: '', surveyDate: wlToday(),
      addrRadiusMm: WL_ADDR_RADIUS_MM_DEFAULT };   // v23: 주소 검색 반경(mm), 기본 2.5
  }
  function wlAddrRadiusMm() {
    var v = (wl && wl.header) ? parseFloat(wl.header.addrRadiusMm) : NaN;
    if (!isFinite(v) || v < 0) return WL_ADDR_RADIUS_MM_DEFAULT;
    return v;
  }
  function wlAddrRadiusPt() {
    var mm = wlAddrRadiusMm();
    // v29: DXF 모드는 페이지 단위가 실척(DXF unit) — 종이 mm 기준을 같은 실척 반경으로 환산
    if (docMode === 'dxf') return mm * MM_TO_PT / CAD_PER_PT;
    return mm * MM_TO_PT;
  }
  function wlNewCol() {
    return {
      serial: '', area: '', district: '', mapNo: '', roadAddr: '', inspector: '',
      surveyDate: wlLastSurveyDate || wlToday(),
      dongri: '', jibun: '', owner: '', building: '', residence: '', toilet: [],
      septicCount: '', septic: '', indoor: [], paving: '', roadWidth: '', roadCond: '',
      indoorDrain: '', pipeKind: '', gate: '', yardTap: '', eaves: '', notes: [],
      special: '', oseu: '', jipseu: '', usu: ''
    };
  }
  function wlNormalizeCol(c) {
    WL_ROWS.forEach(function (row) {
      if (row.type === 'multi') {
        if (!Array.isArray(c[row.key])) c[row.key] = (c[row.key] ? [String(c[row.key])] : []);
        c[row.key] = c[row.key].map(wlStripNum).filter(function (x) { return x !== ''; });
      } else if (row.type === 'choice') {
        if (typeof c[row.key] === 'string') c[row.key] = wlStripNum(c[row.key]);
      } else if (row.type === 'special' && row.kind === 'septic') {
        if (typeof c.septic === 'string') c.septic = wlStripNum(c.septic);
      } else if (row.type === 'special' && row.kind === 'roadWidth') {
        if (typeof c.roadCond === 'string') c.roadCond = wlStripNum(c.roadCond);
      }
      if (row.key === 'roadAddr') c.roadAddr = normalizeRoadAddr(c.roadAddr);   // v24
    });
  }
  function loadWorklog(rawOverride) {
    var header = wlDefaultHeader();
    var cols = [];
    var customRows = [];
    var loadedLastDate = '';
    try {
      var wlKey = wlStorageKey();
      var raw = (rawOverride !== undefined) ? rawOverride : (wlKey ? localStorage.getItem(wlKey) : null);
      if (rawOverride === undefined && !raw && wlKey) {
        // v12: 아직 이 PDF의 v2 작업일보가 없고 전역 v1이 아직 이관 전이면 → 지금 연 PDF로 1회 이관
        var legacy = localStorage.getItem(WL_STORAGE_KEY);
        if (legacy && !localStorage.getItem(WL_MIGRATED_KEY)) {
          try { localStorage.setItem(wlKey, legacy); } catch (e1) {}
          try { localStorage.setItem(WL_MIGRATED_KEY, '1'); } catch (e1) {}
          raw = legacy;
        }
      }
      if (raw) {
        var data = JSON.parse(raw);
        if (data && data.header) {
          ['inspector', 'area', 'district', 'mapNo', 'roadAddr', 'surveyDate'].forEach(function (k) {
            if (typeof data.header[k] === 'string') header[k] = data.header[k];
          });
          if (data.header.addrRadiusMm != null && isFinite(parseFloat(data.header.addrRadiusMm)) && parseFloat(data.header.addrRadiusMm) >= 0) {
            header.addrRadiusMm = parseFloat(data.header.addrRadiusMm);
          }
        }
        if (data && typeof data.lastSurveyDate === 'string' && data.lastSurveyDate) loadedLastDate = data.lastSurveyDate;
        if (data && Array.isArray(data.customRows)) {
          customRows = data.customRows.filter(function (r) { return r && r.name; }).map(function (r, i) {
            return { key: String(r.key || ('c' + (i + 1))), name: String(r.name) };
          });
        }
        if (data && Array.isArray(data.cols)) {
          for (var i = 0; i < data.cols.length; i++) {
            var c = wlNewCol();
            var src = data.cols[i] || {};
            Object.keys(c).forEach(function (k) {
              if (src[k] === undefined || src[k] === null) return;
              if (Array.isArray(c[k])) c[k] = Array.isArray(src[k]) ? src[k].map(String) : (String(src[k]).trim() ? [String(src[k])] : []);
              else if (k === 'oseu' || k === 'jipseu' || k === 'usu') c[k] = (typeof src[k] === 'object' || typeof src[k] === 'string') ? src[k] : '';
              else c[k] = String(src[k]);
            });
            Object.keys(src).forEach(function (k) {
              if (k in c) return;
              var v = src[k];
              if (Array.isArray(v)) c[k] = v.map(String);
              else if (v && typeof v === 'object') c[k] = JSON.parse(JSON.stringify(v));
              else if (v != null) c[k] = String(v);
            });
            if (src.residence === undefined && c.manual && c.manual.residence) c.residence = '';
            cols.push(c);
          }
        }
      }
    } catch (e) {}
    wlLastSurveyDate = loadedLastDate || header.surveyDate || wlToday();
    if (!cols.length) { for (var j = 0; j < WL_MIN_COLS; j++) cols.push(wlNewCol()); }
    cols.forEach(function (c) {
      if (!c.surveyDate) c.surveyDate = wlLastSurveyDate || header.surveyDate || wlToday();
      if (!c.manual || typeof c.manual !== 'object' || Array.isArray(c.manual)) c.manual = {};
      // v17: 빈 2.주거현황 칸에는 '1세대'를 자동으로 쓰지 않는다 (빈칸 '+' 유지, 저장된 값은 그대로)
      wlNormalizeCol(c);
    });
    wl = { header: header, cols: cols, customRows: customRows };
  }
  function saveWorklog() {
    if (!wl) return;
    var wlKey = wlStorageKey();
    if (!wlKey) return;   // v12: 아직 연 PDF가 없으면 메모리 상태만 유지
    try {
      localStorage.setItem(wlKey, JSON.stringify({
        v: 2, header: wl.header, cols: wl.cols,
        customRows: wl.customRows || [], lastSurveyDate: wlLastSurveyDate || ''
      }));
    } catch (e) {}
  }
  function wlColLetter(i) {
    var s = ''; var n = i;
    do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return s;
  }
  function wlAutoSerial(ci) {
    var base = numbering.base != null ? numbering.base : 1;
    return formatNumber(base + ci);
  }
  function wlAllRows() {
    var rows = [];
    var custom = (wl && wl.customRows) || [];
    for (var i = 0; i < WL_ROWS.length; i++) {
      var r = WL_ROWS[i];
      if (r.key === 'oseu') {
        for (var k = 0; k < custom.length; k++) {
          rows.push({ key: 'row_' + custom[k].key, customKey: custom[k].key, label: (15 + k) + '. ' + custom[k].name, type: 'text', custom: true });
        }
      }
      rows.push(r);
    }
    return rows;
  }
  function wlTextPlaceholder(row, ci) {
    if (row.key === 'serial') return wlAutoSerial(ci);
    if (row.hd && wl && wl.header) return wl.header[row.hd] || '';
    return '';
  }
  function wlRecvText(v) {
    if (!v) return '';
    if (typeof v === 'string') return v;
    // v10: 받이 3종은 한 줄에 꼭 들어가게 구분자를 ' · ' 대신 '·' 로 축소
    return [v.mat, v.st, v.note].filter(Boolean).join('·');
  }
  function wlDisplayValue(row, col, ci) {
    if (row.type === 'text') return col[row.key] || '';
    if (row.type === 'multi') return (col[row.key] || []).map(wlStripNum).join(', ');
    if (row.type === 'recv') return wlRecvText(col[row.key]);
    if (row.type === 'choice') return wlStripNum(col[row.key] || '');
    if (row.type === 'special') {
      if (row.kind === 'septic') return [col.septicCount ? (col.septicCount + '개') : '', wlStripNum(col.septic || '')].filter(Boolean).join(' · ');
      if (row.kind === 'roadWidth') return [col.roadWidth ? (col.roadWidth + 'm') : '', wlStripNum(col.roadCond || '')].filter(Boolean).join(' · ');
      return col[row.key] || '';
    }
    return col[row.key] || '';
  }
  function wlCsvValue(row, col, ci) {
    if (row.type === 'text') {
      if (row.key === 'serial') return col.serial || wlAutoSerial(ci);
      var v = col[row.key];
      var out = (v != null && v !== '') ? v : wlTextPlaceholder(row, ci);
      if (row.key === 'roadAddr') return normalizeRoadAddr(out);   // v24: CSV 는 항상 한 줄·공백 하나
      return out;
    }
    return wlDisplayValue(row, col, ci);
  }
  // v8: 완료 열 / 현재 열 판정 (마지막으로 찍은 넘버링 기준)
  function wlSerialNum(s) {
    var m = String(s || '').match(/(\d+)\s*$/);
    return m ? parseInt(m[1], 10) : null;
  }
  function wlSerialPrefix(s) {
    return String(s || '').replace(/\d+\s*$/, '').trim();
  }
  function wlColStatus(ci, col) {
    var lp = numbering.lastPlaced;
    if (lp == null || lp === '') return '';
    var s = col.serial || wlAutoSerial(ci);
    if (!s) return '';
    if (s === lp) return 'current';
    var an = wlSerialNum(s), ln = wlSerialNum(lp);
    if (an != null && ln != null && an < ln && wlSerialPrefix(s) === wlSerialPrefix(lp)) return 'done';
    return '';
  }
  function refreshStatusClasses() {
    if (!wl || !wlTable) return;
    wl.cols.forEach(function (col, ci) {
      var st = wlColStatus(ci, col);
      var tds = wlTable.querySelectorAll('.wl-td[data-col="' + ci + '"]');
      Array.prototype.forEach.call(tds, function (td) {
        td.classList.toggle('wl-done', st === 'done');
        td.classList.toggle('wl-current', st === 'current');
        var inp = td.querySelector('.wl-input');
        if (inp && td.dataset.key !== 'serial') {
          var editingThis = wlEditingDone && wlEditingDone.ci === ci && wlEditingDone.key === td.dataset.key;
          inp.readOnly = (st === 'done') && !editingThis;
        }
      });
    });
  }
  function renderWorklog() {
    if (!wl) loadWorklog();
    var prevLeft = wlScroll.scrollLeft, prevTop = wlScroll.scrollTop;
    wlTable.innerHTML = '';
    var tbody = document.createElement('tbody');
    var rows = wlAllRows();
    var statuses = wl.cols.map(function (col, ci) { return wlColStatus(ci, col); });
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      tr.dataset.key = row.key;
      if (row.custom) { tr.dataset.custom = '1'; tr.dataset.customKey = row.customKey; }
      if (WL_FOLD_KEYS.indexOf(row.key) >= 0 && !wlDongriOpen) tr.hidden = true;   // v24: 기본 접힘
      var lth = document.createElement('th'); lth.className = 'wl-rowlabel';
      var a = document.createElement('span'); a.className = 'wl-rl'; a.textContent = row.label; lth.appendChild(a);
      if (row.hint) { var h = document.createElement('span'); h.className = 'wl-rh'; h.textContent = row.hint; lth.appendChild(h); }
      if (row.key === 'mapNo') {
        // v24: 도엽번호 우측 작은 화살표(▼ 접힘 / ▲ 펼침) — 왼쪽 라벨 칸 폭은 그대로(104px)
        lth.classList.add('wl-rowlabel-hasfold');
        var fb = document.createElement('button');
        fb.type = 'button'; fb.className = 'wl-fold-btn';
        fb.innerHTML = '<svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1.5 1.5 L6 6.2 L10.5 1.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        fb.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
        fb.addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation();
          wlDongriOpen = !wlDongriOpen;
          applyWorklogDongriFold();
          vibrate(8);
        });
        lth.appendChild(fb);
      }
      tr.appendChild(lth);
      wl.cols.forEach(function (col, ci) {
        var td = document.createElement('td'); td.className = 'wl-td'; td.dataset.col = String(ci); td.dataset.key = row.key;
        if (statuses[ci] === 'done') td.classList.add('wl-done');
        else if (statuses[ci] === 'current') td.classList.add('wl-current');
        if (wlCopy && wlCopy.ci === ci && wlCopy.key === row.key) td.classList.add('wl-copy-src');
        if (row.type === 'text') {
          td.classList.add('wl-td-text');
          var isRoad = row.key === 'roadAddr';   // v24: 도로명 주소는 2줄 textarea (열 폭 100px 유지)
          var inp = document.createElement(isRoad ? 'textarea' : 'input');
          if (isRoad) { inp.rows = 2; inp.className = 'wl-input wl-road'; inp.value = wlRoadAddrDisplay(col.roadAddr); }
          else { inp.type = 'text'; inp.className = 'wl-input'; inp.value = col[row.key] != null ? String(col[row.key]) : ''; }
          inp.autocomplete = 'off'; inp.spellcheck = false;
          inp.dataset.col = String(ci); inp.dataset.key = row.key;
          inp.placeholder = wlTextPlaceholder(row, ci);
          if (statuses[ci] === 'done' && row.key !== 'serial') inp.readOnly = true;
          inp.addEventListener('input', function () {
            if (isRoad) {
              // v24: 입력 중에는 앞뒤 공백(타이핑 중인 칸)은 살리고 줄바꿈·겹공백만 정리
              wl.cols[ci].roadAddr = String(inp.value || '').replace(/[\r\n]+/g, ' ').replace(/\u00A0/g, ' ').replace(/ {2,}/g, ' ');
              wlMarkManual(ci, 'roadAddr');
              saveWorklog();
              wlRoadAutoSize(inp);
              return;
            }
            wl.cols[ci][row.key] = inp.value;
            wlMarkManual(ci, row.key);
            if (row.isDate) wlLastSurveyDate = inp.value.trim();
            saveWorklog();
            if (row.key === 'serial') refreshStatusClasses();
          });
          inp.addEventListener('blur', function () {
            if (wlEditingDone && wlEditingDone.inp === inp) wlEditingDone = null;
            if (isRoad) {
              // v24: 편집 끝나면 공백 하나로 정리하고 다시 2줄로 보여 준다
              var norm = normalizeRoadAddr(inp.value);
              wl.cols[ci].roadAddr = norm;
              inp.value = wlRoadAddrDisplay(norm);
              saveWorklog();
              wlRoadAutoSize(inp);
            }
            if (wlColStatus(ci, wl.cols[ci]) === 'done' && row.key !== 'serial') inp.readOnly = true;
          });
          if (isRoad) {
            inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
          }
          td.appendChild(inp);
        } else {
          td.classList.add('wl-td-choice');
          if (row.type === 'recv') td.classList.add('wl-td-recv');
          var val = document.createElement('div'); val.className = 'wl-val'; val.dataset.col = String(ci); val.dataset.key = row.key;
          var txt = wlDisplayValue(row, col, ci);
          if (txt) val.textContent = txt; else val.classList.add('empty');
          td.appendChild(val);
          td.addEventListener('click', function () {
            if (performance.now() < wlSuppressClickUntil) return;
            if (wlCopy) return;
            openWorklogModal(ci, row.key);
          });
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    wlTable.appendChild(tbody);
    Array.prototype.forEach.call(wlTable.querySelectorAll('textarea.wl-road'), wlRoadAutoSize);
    applyWorklogDongriFold();
    wlScroll.scrollLeft = prevLeft; wlScroll.scrollTop = prevTop;
    updateCopyBar();
  }
  function wlUpdateCell(ci, key) {
    var row = WL_ROW_MAP[key]; var col = wl && wl.cols && wl.cols[ci];
    if (!col) return;
    if (!row) {
      var inpC = wlTable.querySelector('.wl-input[data-col="' + ci + '"][data-key="' + key + '"]');
      if (inpC) inpC.value = col[key] != null ? String(col[key]) : '';
      return;
    }
    if (row.type === 'text') {
      var inp = wlTable.querySelector('.wl-input[data-col="' + ci + '"][data-key="' + key + '"]');
      if (inp) {
        inp.value = key === 'roadAddr' ? wlRoadAddrDisplay(col[key]) : (col[key] || '');
        inp.placeholder = wlTextPlaceholder(row, ci);
        if (key === 'roadAddr') wlRoadAutoSize(inp);
      }
    } else {
      var el = wlTable.querySelector('.wl-val[data-col="' + ci + '"][data-key="' + key + '"]');
      if (el) {
        var t = wlDisplayValue(row, col, ci);
        el.textContent = t;
        el.classList.toggle('empty', !t);
      }
    }
  }
  // v9: 사용자가 직접 고친 칸 표시 (자동입력이 덮어쓰지 않도록)
  function wlManualOf(col) {
    if (!col.manual || typeof col.manual !== 'object' || Array.isArray(col.manual)) col.manual = {};
    return col.manual;
  }
  function wlMarkManual(ci, key) {
    var col = wl && wl.cols && wl.cols[ci];
    if (!col) return;
    wlManualOf(col)[key] = true;
  }
  // v9: 11.마당수도 수동 변경 → 12.처마설치 자동 파생 (팝업 없음)
  function wlCascadeYardTap(ci, tapVal) {
    var col = wl && wl.cols && wl.cols[ci];
    if (!col) return;
    var cur = wlStripNum(col.eaves || '');
    if (tapVal === '무') {
      col.eaves = '-';
      wlUpdateCell(ci, 'eaves');
    } else if (tapVal === '유') {
      if (cur !== '유' && cur !== '무') {
        col.eaves = '무';
        wlUpdateCell(ci, 'eaves');
      }
    }
    saveWorklog();
  }
  function wlApplyValue(ci, key, value) {
    if (!wl || !wl.cols[ci]) return;
    wl.cols[ci][key] = value;
    wlMarkManual(ci, key);
    wlUpdateCell(ci, key);
    saveWorklog();
    vibrate(8);
  }
  function wlCommitSpecial(ci, key, patch) {
    if (!wl || !wl.cols[ci]) return;
    Object.keys(patch).forEach(function (k) { wl.cols[ci][k] = patch[k]; });
    wlMarkManual(ci, key);
    wlUpdateCell(ci, key);
    saveWorklog();
    vibrate(8);
  }
  function addWorklogCol() {
    if (!wl) loadWorklog();
    wl.cols.push(wlNewCol());
    saveWorklog();
    renderWorklog();
    wlScroll.scrollLeft = wlScroll.scrollWidth;
    vibrate(8);
  }
  wlAddColBtn.addEventListener('click', addWorklogCol);

  // v8: + 행 추가 (14.특이사항 아래, 15. 동의서 …)
  function openWlRowModal() {
    if (!wl) loadWorklog();
    wlRowNameInput.value = '';
    clearPointers();
    markModalOpen(wlRowModal);
    setTimeout(function () { try { wlRowNameInput.focus(); } catch (e) {} }, 40);
  }
  function addWorklogCustomRow() {
    var name = String(wlRowNameInput.value || '').trim();
    if (!name) { toast('행 이름을 입력해 주세요'); return; }
    if (!wl.customRows) wl.customRows = [];
    var maxN = 0;
    wl.customRows.forEach(function (r) { var m = String(r.key).match(/(\d+)/); if (m) maxN = Math.max(maxN, parseInt(m[1], 10)); });
    wl.customRows.push({ key: 'c' + (maxN + 1), name: name });
    saveWorklog();
    markModalClosed(wlRowModal);
    renderWorklog();
    toast((15 + wl.customRows.length - 1) + '. ' + name + ' 추가');
    vibrate(8);
  }
  wlAddRowBtn.addEventListener('click', openWlRowModal);
  wlRowCancel.addEventListener('click', function () { if (!modalClickAllowed(wlRowModal)) return; markModalClosed(wlRowModal); });
  wlRowOk.addEventListener('click', function () { if (!modalClickAllowed(wlRowModal)) return; addWorklogCustomRow(); });
  wlRowNameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (modalClickAllowed(wlRowModal)) addWorklogCustomRow(); } });
  wlRowModal.addEventListener('click', function (e) { if (e.target === wlRowModal && modalClickAllowed(wlRowModal)) markModalClosed(wlRowModal); });

  // ── v9: 사용자 추가 행 삭제 (왼쪽 고정 행 이름 1초 꾹) ──────────────────
  function wlCustomRowLabel(key) {
    var cr = (wl && wl.customRows) || [];
    for (var i = 0; i < cr.length; i++) if (cr[i].key === key) return (15 + i) + '. ' + cr[i].name;
    return '';
  }
  function openWlDelRowModal(key) {
    if (!wl) return;
    var label = wlCustomRowLabel(key);
    if (!label) return;
    wlPendingDelKey = key;
    if (wlDelRowName) wlDelRowName.textContent = label;
    clearPointers();
    markModalOpen(wlDelRowModal);
  }
  function closeWlDelRowModal() {
    if (wlDelRowModal && !wlDelRowModal.hidden) markModalClosed(wlDelRowModal);
    wlPendingDelKey = null;
  }
  function deleteWorklogCustomRow(key) {
    if (!wl || !wl.customRows) return;
    var idx = -1;
    for (var i = 0; i < wl.customRows.length; i++) if (wl.customRows[i].key === key) { idx = i; break; }
    if (idx < 0) return;
    var label = (15 + idx) + '. ' + wl.customRows[idx].name;
    wl.customRows.splice(idx, 1);
    var rk = 'row_' + key;
    wl.cols.forEach(function (c) { if (c && Object.prototype.hasOwnProperty.call(c, rk)) delete c[rk]; });
    if (wlCopy && wlCopy.key === rk) cancelWlCopy();
    saveWorklog();
    renderWorklog();
    toast(label + ' 삭제');
    vibrate(10);
  }
  wlDelRowCancel.addEventListener('click', function () { if (!modalClickAllowed(wlDelRowModal)) return; closeWlDelRowModal(); });
  wlDelRowOk.addEventListener('click', function () {
    if (!modalClickAllowed(wlDelRowModal)) return;
    var k = wlPendingDelKey;
    closeWlDelRowModal();
    if (k) deleteWorklogCustomRow(k);
  });
  wlDelRowModal.addEventListener('click', function (e) { if (e.target === wlDelRowModal && modalClickAllowed(wlDelRowModal)) closeWlDelRowModal(); });

  // ── v22: 작업일보 빈(회색) 열 삭제 — 일련번호 머리글 0.45초 꾹 ────────────
  //  도면에 실제로 찍힌 번호와 연결된(serial 있음) 열은 기존대로 그 번호로 이동.
  //  serial === '' 인 빈 자리표시열(도면 번호 없음)만 삭제 확인창을 연다.
  function wlColHasPlacedNumber(ci, col) {
    if (col && String(col.serial || '').trim() !== '') return true;
    var auto = wlAutoSerial(ci);
    if (!auto) return false;
    // 다른 열이 이미 그 번호를 가지고 있으면 이 빈 열은 자리표시열이다
    var claimedByOther = false;
    if (wl && wl.cols) {
      wl.cols.forEach(function (c, i) {
        if (i !== ci && c && String(c.serial || '').trim() === auto) claimedByOther = true;
      });
    }
    if (claimedByOther) return false;
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type === 'number' && a.text && normalizeNumberQuery(a.text) === normalizeNumberQuery(auto)) return true;
    }
    return false;
  }
  function wlColIsEmptyPlaceholder(ci, col) {
    if (!wl || !wl.cols || !col) return false;
    return !wlColHasPlacedNumber(ci, col);
  }
  function wlDelColDisplaySerial(ci, col) {
    return String((col && col.serial) || wlAutoSerial(ci) || '').trim();
  }
  function openWlDelColModal(ci) {
    if (!wl || !wl.cols || !wl.cols[ci]) return;
    if (!wlColIsEmptyPlaceholder(ci, wl.cols[ci])) return;
    wlPendingDelCi = ci;
    if (wlDelColName) wlDelColName.textContent = wlDelColDisplaySerial(ci, wl.cols[ci]) + ' 열을 삭제할까요?';
    clearPointers();
    markModalOpen(wlDelColModal);
  }
  function closeWlDelColModal() {
    if (wlDelColModal && !wlDelColModal.hidden) markModalClosed(wlDelColModal);
    wlPendingDelCi = -1;
  }
  function deleteWorklogCol(ci) {
    if (!wl || !wl.cols || !wl.cols[ci]) return;
    if (!wlColIsEmptyPlaceholder(ci, wl.cols[ci])) return;
    var label = wlDelColDisplaySerial(ci, wl.cols[ci]);
    if (wlCopy) cancelWlCopy();
    if (wlEditingDone && wlEditingDone.ci === ci) wlEditingDone = null;
    wl.cols.splice(ci, 1);
    saveWorklog();
    renderWorklog();
    toast(label + ' 열을 삭제했어요');
    vibrate(10);
  }
  wlDelColCancel.addEventListener('click', function () { if (!modalClickAllowed(wlDelColModal)) return; closeWlDelColModal(); });
  wlDelColOk.addEventListener('click', function () {
    if (!modalClickAllowed(wlDelColModal)) return;
    var ci = wlPendingDelCi;
    closeWlDelColModal();
    if (ci >= 0) deleteWorklogCol(ci);
  });
  wlDelColModal.addEventListener('click', function (e) { if (e.target === wlDelColModal && modalClickAllowed(wlDelColModal)) closeWlDelColModal(); });

  // ── v8: 같은 행 탭 복사 / 0.5초 꾹 편집 ─────────────────────────────────
  function wlCellFromEvent(e) {
    var el = e.target && e.target.closest ? e.target.closest('td.wl-td') : null;
    if (!el || !wlTable.contains(el)) return null;
    return { td: el, ci: parseInt(el.dataset.col, 10), key: el.dataset.key };
  }
  function wlCellValueText(ci, key) {
    var col = wl && wl.cols && wl.cols[ci];
    if (!col) return '';
    var row = WL_ROW_MAP[key];
    if (row) {
      if (row.type === 'text') {
        if (row.key === 'roadAddr') return normalizeRoadAddr(col[key]);
        return String(col[key] || '').trim();
      }
      return wlDisplayValue(row, col, ci);
    }
    return String(col[key] || '').trim();
  }
  function wlCloneVal(v) {
    if (Array.isArray(v)) return v.slice();
    if (v && typeof v === 'object') return JSON.parse(JSON.stringify(v));
    return v;
  }
  // v10: 도로명 주소 스마트 복사 — 첫 번째 공백까지(포함)만 복사 (예: '안양천서로 249' → '안양천서로 ')
  function wlCopyValueFor(ci, key) {
    var raw = wlCellValueText(ci, key);
    if (key === 'roadAddr') {
      var t = normalizeRoadAddr(raw);
      var m = t.match(/\s/);
      if (m && m.index >= 0) return t.slice(0, m.index + 1);
      return t;
    }
    return raw;
  }
  function updateCopyBar() {
    if (wlCopy) {
      var txt = (wlCopy.val != null) ? wlCopy.val : wlCellValueText(wlCopy.ci, wlCopy.key);
      wlCopyText.textContent = '복사 중: ' + txt + ' (같은 행 탭 / 취소)';
      wlCopyBar.hidden = false;
    } else {
      wlCopyBar.hidden = true;
      wlCopyText.textContent = '';
    }
  }
  function enterWlCopy(ci, key) {
    if (key === 'serial') return false;
    if (wlCellValueText(ci, key) === '') return false;
    wlCopy = { ci: ci, key: key, val: wlCopyValueFor(ci, key) };
    Array.prototype.forEach.call(wlTable.querySelectorAll('.wl-copy-src'), function (el) { el.classList.remove('wl-copy-src'); });
    var td = wlTable.querySelector('.wl-td[data-col="' + ci + '"][data-key="' + key + '"]');
    if (td) td.classList.add('wl-copy-src');
    updateCopyBar();
    vibrate(8);
    return true;
  }
  function cancelWlCopy() {
    if (!wlCopy) return;
    wlCopy = null;
    Array.prototype.forEach.call(wlTable.querySelectorAll('.wl-copy-src'), function (el) { el.classList.remove('wl-copy-src'); });
    updateCopyBar();
  }
  function wlPasteCopy(tci) {
    if (!wlCopy) return;
    var key = wlCopy.key;
    var srcCol = wl.cols[wlCopy.ci], dstCol = wl.cols[tci];
    if (!srcCol || !dstCol) return;
    // v10: 도로명 주소는 '안양천서로 ' 접두어만 넣고 바로 입력칸에 포커스(커서 끝, 공백 뒤) — 이어서 '23'만 치면 됨
    if (key === 'roadAddr' && typeof wlCopy.val === 'string') {
      dstCol[key] = wlCopy.val;
      wlMarkManual(tci, key);
      wlUpdateCell(tci, key);
      saveWorklog();
      var inp = wlTable.querySelector('.wl-input[data-col="' + tci + '"][data-key="' + key + '"]');
      if (inp) {
        inp.value = wlCopy.val;   // v24: 접두어 뒤 공백까지 유지해 이어서 번호만 입력
        wlEditingDone = { ci: tci, key: key, inp: inp };
        inp.readOnly = false;
        try { inp.focus(); } catch (e) {}
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
        wlRoadAutoSize(inp);
      }
      toast('도로명 붙여넣기 · 이어서 입력하세요');
      vibrate(10);
      return;
    }
    dstCol[key] = wlCloneVal(srcCol[key]);
    wlMarkManual(tci, key);
    wlUpdateCell(tci, key);
    saveWorklog();
    toast('붙여넣었어요');
    vibrate(10);
  }
  function wlHandleCopyTap(ci, key) {
    if (!wlCopy) return;
    if (key === wlCopy.key) {
      if (ci !== wlCopy.ci) {
        wlPasteCopy(ci);
        cancelWlCopy();
      } else {
        cancelWlCopy();
      }
      return;
    }
    cancelWlCopy();
    toast('복사 취소');
  }
  function wlOpenEditForCell(ci, key) {
    var row = WL_ROW_MAP[key];
    if (!row || row.type === 'text') {
      var inp = wlTable.querySelector('.wl-input[data-col="' + ci + '"][data-key="' + key + '"]');
      if (inp) {
        wlEditingDone = { ci: ci, key: key, inp: inp };
        inp.readOnly = false;
        try { inp.focus(); inp.select(); } catch (e) {}
      }
    } else {
      openWorklogModal(ci, key);
    }
  }
  function wlEndPress() {
    if (wlPress) {
      if (wlPress.timer) clearTimeout(wlPress.timer);
      if (wlPress.inp) { try { wlPress.inp.readOnly = false; } catch (e) {} }
      wlPress = null;
    }
  }
  function wlEndRowPress() {
    if (wlRowPress) { if (wlRowPress.timer) clearTimeout(wlRowPress.timer); wlRowPress = null; }
  }
  function wlOnPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    wlEndPress();
    wlEndRowPress();
    wlSuppressClickUntil = 0;   // 새 터치/클릭이 시작되면 이전 클릭 억제는 끝난 것
    // v9: 사용자 추가 행의 왼쪽 행 이름을 1초 꾹 누르면 삭제 확인 모달 (기본 행은 무시)
    var rl = (e.target && e.target.closest) ? e.target.closest('th.wl-rowlabel') : null;
    if (rl) {
      var trEl = rl.closest('tr');
      if (trEl && trEl.dataset.custom === '1' && trEl.dataset.customKey) {
        e.preventDefault();
        wlSuppressClickUntil = performance.now() + 600;
        var rp = { x: e.clientX, y: e.clientY, timer: null, fired: false, key: trEl.dataset.customKey };
        rp.timer = setTimeout(function () {
          if (wlRowPress !== rp) return;
          rp.fired = true; rp.timer = null; wlRowPress = null;
          wlSuppressClickUntil = performance.now() + 600;
          vibrate(16);
          openWlDelRowModal(rp.key);
        }, ROW_DELETE_HOLD_MS);
        wlRowPress = rp;
      }
      return;
    }
    var cell = wlCellFromEvent(e);
    if (!cell) return;
    var td = cell.td;
    var isDone = td.classList.contains('wl-done');
    var isSerial = cell.key === 'serial';
    if (isSerial && !wlCopy) {
      // v21 #1A: 일련번호(세대) 열 머리글을 0.45초 꾹 누르면 작업일보를 닫고 도면의 그 번호로 바로 이동
      e.preventDefault();
      wlSuppressClickUntil = performance.now() + 700;
      var hInp = td.querySelector('input.wl-input');
      if (hInp) hInp.readOnly = true;   // 꾹 누르는 동안 입력칸 포커스·키보드 방지
      var hp = { ci: cell.ci, key: 'serial', x: e.clientX, y: e.clientY, timer: null, longFired: false, td: td, inp: hInp, header: true };
      hp.timer = setTimeout(function () {
        if (wlPress !== hp) return;
        hp.longFired = true; hp.timer = null; wlPress = null;
        if (hp.inp) { try { hp.inp.readOnly = false; } catch (e) {} }
        wlSuppressClickUntil = performance.now() + 800;
        vibrate(14);
        // v22: 빈 자리표시열이면 삭제 확인, 실제 세대 열이면 그 번호로 이동
        if (wlColIsEmptyPlaceholder(hp.ci, wl.cols[hp.ci])) openWlDelColModal(hp.ci);
        else wlHeaderJump(hp.ci);
      }, WL_HEADER_HOLD_MS);
      wlPress = hp;
      return;
    }
    if (wlCopy) {
      e.preventDefault();
      wlSuppressClickUntil = performance.now() + 500;
      wlPress = { ci: cell.ci, key: cell.key, x: e.clientX, y: e.clientY, timer: null, longFired: false, td: td };
      return;
    }
    if (isDone && !isSerial) {
      e.preventDefault();
      wlSuppressClickUntil = performance.now() + 500;
      var press = { ci: cell.ci, key: cell.key, x: e.clientX, y: e.clientY, timer: null, longFired: false, td: td };
      press.timer = setTimeout(function () {
        if (wlPress !== press) return;
        press.longFired = true;
        wlPress = null;
        wlSuppressClickUntil = performance.now() + 500;
        wlOpenEditForCell(cell.ci, cell.key);
        vibrate(14);
      }, 500);
      wlPress = press;
      return;
    }
  }
  function wlOnPointerMove(e) {
    if (wlRowPress && Math.hypot(e.clientX - wlRowPress.x, e.clientY - wlRowPress.y) > 10) wlEndRowPress();
    if (!wlPress) return;
    if (Math.hypot(e.clientX - wlPress.x, e.clientY - wlPress.y) > 10) wlEndPress();
  }
  function wlOnPointerUp(e) {
    if (wlRowPress) { wlEndRowPress(); return; }
    var press = wlPress;
    if (!press) return;
    wlPress = null;
    if (press.timer) clearTimeout(press.timer);
    if (press.longFired) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) {
      if (press.inp) { try { press.inp.readOnly = false; } catch (err) {} }
      return;
    }
    if (press.header) {
      // v21: 짧게 탭하면 기존처럼 일련번호 칸 편집
      if (press.inp) { try { press.inp.readOnly = false; } catch (err) {} }
      wlOpenEditForCell(press.ci, 'serial');
      wlSuppressClickUntil = performance.now() + 500;
      return;
    }
    if (wlCopy) {
      wlHandleCopyTap(press.ci, press.key);
      wlSuppressClickUntil = performance.now() + 500;
      return;
    }
    var td = press.td;
    if (td.classList.contains('wl-done') && press.key !== 'serial') {
      if (!enterWlCopy(press.ci, press.key)) toast('빈 칸이에요');
      wlSuppressClickUntil = performance.now() + 500;
    }
  }
  wlTable.addEventListener('pointerdown', wlOnPointerDown);
  window.addEventListener('pointermove', wlOnPointerMove, { passive: true });
  window.addEventListener('pointerup', wlOnPointerUp);
  window.addEventListener('pointercancel', function () { wlEndPress(); wlEndRowPress(); });
  wlTable.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  wlCopyCancel.addEventListener('click', function () { cancelWlCopy(); });

  function wlOptionButton(label, selected, onTap) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'wl-opt' + (selected ? ' on' : '');
    b.textContent = label;
    b.addEventListener('click', onTap);
    return b;
  }
  function closeWlModal() {
    if (!wlModal.hidden) markModalClosed(wlModal);
    wlModalCommit = null; wlModalClearFn = null; wlModalState = null;
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  }
  function openWorklogModal(ci, key) {
    if (!wl) loadWorklog();
    var row = WL_ROW_MAP[key]; var col = wl.cols[ci];
    if (!row || !col) return;
    wlModalState = { ci: ci, key: key, row: row };
    wlModalCommit = null; wlModalClearFn = null;
    wlModalTitle.textContent = row.label;
    wlModalBody.innerHTML = '';
    wlModalBody.dataset.kind = row.type;
    wlModalOk.hidden = true;
    wlModalClear.hidden = false;

    function showOk(fn, clearFn) {
      wlModalCommit = fn;
      if (clearFn) wlModalClearFn = clearFn;
      wlModalOk.hidden = false;
    }

    if (row.type === 'choice') {
      var cur = wlStripNum(col[key] || '');
      var otherLabel = '기타(내용)';
      var otherActive = !!(row.other && cur.indexOf('기타') === 0);
      var otherText = '';
      if (otherActive) {
        var mm = cur.match(/^기타\((.*)\)$/);
        otherText = mm ? mm[1] : cur.replace(/^기타\s*/, '');
      }
      var grid = document.createElement('div'); grid.className = 'wl-opt-grid';
      var otherInput = document.createElement('input');
      otherInput.type = 'text'; otherInput.className = 'wl-other-input'; otherInput.placeholder = '기타 내용 입력';
      otherInput.value = otherText; otherInput.hidden = !otherActive;
      otherInput.autocomplete = 'off'; otherInput.spellcheck = false;
      var commitOther = function () {
        var t = otherInput.value.trim();
        wlApplyValue(ci, key, t ? ('기타(' + t + ')') : '기타');
      };
      row.options.forEach(function (opt) {
        var isOther = !!(row.other && opt === otherLabel);
        var optVal = wlStripNum(opt);
        var b = wlOptionButton(opt, isOther ? otherActive : (!otherActive && cur === optVal), function () {
          if (isOther) {
            otherActive = !otherActive;
            otherInput.hidden = !otherActive;
            Array.prototype.forEach.call(grid.children, function (el) { el.classList.toggle('on', el === b ? otherActive : false); });
            wlModalOk.hidden = !otherActive;
            wlModalCommit = otherActive ? commitOther : null;
            return;
          }
          otherActive = false; otherInput.hidden = true;
          wlApplyValue(ci, key, optVal);
          if (key === 'yardTap') wlCascadeYardTap(ci, optVal);   // v9: 팝업 없이 처마 자동 파생
          closeWlModal();
        });
        grid.appendChild(b);
      });
      wlModalBody.appendChild(grid);
      if (row.other) {
        wlModalBody.appendChild(otherInput);
        if (otherActive) showOk(commitOther);
        otherInput.addEventListener('input', function () { if (otherActive) wlModalCommit = commitOther; });
      }
      wlModalClearFn = function () {
        wlApplyValue(ci, key, '');
      };

    } else if (row.type === 'multi') {
      var selected = Array.isArray(col[key]) ? col[key].map(wlStripNum) : [];
      var grid2 = document.createElement('div'); grid2.className = 'wl-opt-grid';
      row.options.forEach(function (opt) {
        var optVal = wlStripNum(opt);
        var b = wlOptionButton(opt, selected.indexOf(optVal) >= 0, function () {
          var i = selected.indexOf(optVal);
          if (i >= 0) selected.splice(i, 1); else selected.push(optVal);
          b.classList.toggle('on', i < 0);
        });
        grid2.appendChild(b);
      });
      wlModalBody.appendChild(grid2);
      showOk(function () { wlApplyValue(ci, key, selected.slice()); }, function () { wlApplyValue(ci, key, []); });

    } else if (row.type === 'special' && row.kind === 'residence') {
      // v14: 2줄 원탭 버튼 — 1줄 세대 [1세대][2세대][3세대] · 2줄 상주인구 [1][2][3][4][입력]
      //  · 탭으로 고르고 [확인]으로 저장(manual.residence=true), 표시·CSV '1세대' / '1세대 / 3명' 형식 유지
      //  · 저장된 '7세대'·'2세대 5명' 같은 기존 값은 그대로 보여 주고, 손대지 않으면 그대로 유지
      // v17: 빈 칸에서 열면 '1세대'를 미리 선택 — [2] + [확인] → '1세대 2명' (공백 구분)
      //  · 저장된 값은 손대지 않고 [확인]하면 원래 문구 그대로 유지
      var curRes = String(col.residence || '').trim();
      var resEmpty = curRes === '';
      var resTouched = false;
      var mh = curRes.match(/([0-9]+)\s*세대/);
      var mp = curRes.match(/([0-9]+)\s*명/);
      var hhNum = mh ? mh[1] : '';
      var popNum = mp ? mp[1] : '';
      var resSelHh = resEmpty ? '1' : (['1', '2', '3'].indexOf(hhNum) >= 0 ? hhNum : '');
      var resLegacyHh = (hhNum && !resSelHh) ? (hhNum + '세대') : '';
      var resPopSel = ['1', '2', '3', '4'].indexOf(popNum) >= 0 ? popNum : '';
      var resPopInit = (popNum && !resPopSel) ? popNum : ((!mh && !mp) ? curRes : '');
      var resPopCustom = resPopInit !== '';
      var resHhLbl = document.createElement('div'); resHhLbl.className = 'wl-rec-label'; resHhLbl.textContent = '세대';
      var resHhBtns = document.createElement('div'); resHhBtns.className = 'wl-qty-btns cols-3 wl-res-btns';
      var resPopLbl = document.createElement('div'); resPopLbl.className = 'wl-rec-label'; resPopLbl.textContent = '상주인구';
      var resPopBtns = document.createElement('div'); resPopBtns.className = 'wl-qty-btns cols-5 wl-res-pop-btns';
      var resPopField = document.createElement('div'); resPopField.className = 'wl-qty-field wl-res-field'; resPopField.hidden = !resPopCustom;
      var resPopIn = document.createElement('input'); resPopIn.type = 'text'; resPopIn.className = 'wl-res-input';
      resPopIn.inputMode = 'text'; resPopIn.autocomplete = 'off'; resPopIn.spellcheck = false;
      resPopIn.placeholder = '직접 입력 (예: 5)';
      resPopIn.value = resPopInit;
      var resPopUnit = document.createElement('span'); resPopUnit.className = 'wl-qty-unit'; resPopUnit.textContent = '명';
      resPopField.appendChild(resPopIn); resPopField.appendChild(resPopUnit);
      var resPopInputBtn = null;
      function resBuildValue() {
        var hh = resSelHh ? (resSelHh + '세대') : resLegacyHh;
        var t = resPopCustom ? String(resPopIn.value || '').trim() : '';
        if (!resPopCustom && resPopSel) t = resPopSel + '명';
        if (t && /^[0-9]+$/.test(t)) t = t + '명';
        if (t && t.indexOf('세대') >= 0) return t;   // '2세대 5명'처럼 직접 쓴 문구는 그대로 (v13)
        if (hh && t) return hh + ' ' + t;
        return hh || t;
      }
      function syncResBtns() {
        Array.prototype.forEach.call(resHhBtns.children, function (b) {
          b.classList.toggle('on', b.dataset.hh === resSelHh);
        });
        Array.prototype.forEach.call(resPopBtns.children, function (b) {
          if (b === resPopInputBtn) b.classList.toggle('on', resPopCustom);
          else b.classList.toggle('on', !resPopCustom && b.dataset.pop === resPopSel);
        });
      }
      ['1', '2', '3'].forEach(function (n) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'wl-qty-btn';
        b.dataset.hh = n; b.textContent = n + '세대';
        b.addEventListener('click', function () {
          resSelHh = n; resLegacyHh = ''; resTouched = true;
          syncResBtns();
        });
        resHhBtns.appendChild(b);
      });
      ['1', '2', '3', '4'].forEach(function (n) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'wl-qty-btn';
        b.dataset.pop = n; b.textContent = n;
        b.addEventListener('click', function () {
          resPopSel = n; resPopCustom = false; resPopIn.value = ''; resPopField.hidden = true; resTouched = true;
          syncResBtns();
        });
        resPopBtns.appendChild(b);
      });
      resPopInputBtn = document.createElement('button'); resPopInputBtn.type = 'button'; resPopInputBtn.className = 'wl-qty-btn';
      resPopInputBtn.dataset.pop = 'input'; resPopInputBtn.textContent = '입력';
      resPopInputBtn.addEventListener('click', function () {
        resPopCustom = true; resTouched = true;
        resPopField.hidden = false;
        if (resPopIn.value === '' && resPopSel) resPopIn.value = resPopSel;
        syncResBtns();
        try { resPopIn.focus(); } catch (e) {}
      });
      resPopBtns.appendChild(resPopInputBtn);
      resPopIn.addEventListener('input', function () {
        resPopCustom = true; resPopSel = ''; resTouched = true;
        syncResBtns();
      });
      wlModalBody.appendChild(resHhLbl);
      wlModalBody.appendChild(resHhBtns);
      wlModalBody.appendChild(resPopLbl);
      wlModalBody.appendChild(resPopBtns);
      wlModalBody.appendChild(resPopField);
      syncResBtns();
      showOk(function () {
        wlApplyValue(ci, 'residence', (!resTouched && !resEmpty) ? curRes : resBuildValue());
      }, function () { wlApplyValue(ci, 'residence', ''); });

    } else if (row.type === 'special' && row.kind === 'septic') {
      // v23 #1: 맨 위에 [1개][2개][입력] 빠른 버튼 줄 — 아래 기존 1.단독/2.공동/3.공용/4.직투입 선택지는 그대로
      //  · 1개/2개는 개수만 바꾸고 이미 고른 종류(단독/공동…)는 유지한다.
      var numKey = 'septicCount';
      var numUnit = '개';
      var optKey = 'septic';
      var curCount = String(col[numKey] == null ? '' : col[numKey]).trim();
      var selCount = (curCount === '1' || curCount === '2') ? curCount : '';
      var countCustom = curCount !== '' && selCount === '';
      var qtyBtns = document.createElement('div');
      qtyBtns.className = 'wl-qty-btns cols-3 wl-septic-qty-btns';
      var qtyField = document.createElement('div');
      qtyField.className = 'wl-qty-field wl-septic-field';
      qtyField.hidden = !countCustom;
      var numIn = document.createElement('input');
      numIn.type = 'text'; numIn.className = 'wl-septic-input'; numIn.inputMode = 'numeric';
      numIn.pattern = '[0-9]*'; numIn.autocomplete = 'off'; numIn.spellcheck = false;
      numIn.placeholder = '개수 (예: 3)';
      numIn.value = countCustom ? curCount : '';
      var lblU = document.createElement('span');
      lblU.className = 'wl-qty-unit'; lblU.textContent = numUnit;
      qtyField.appendChild(numIn); qtyField.appendChild(lblU);
      var countInputBtn = null;
      function syncSepticQty() {
        Array.prototype.forEach.call(qtyBtns.children, function (b) {
          if (b === countInputBtn) b.classList.toggle('on', countCustom);
          else b.classList.toggle('on', !countCustom && b.dataset.count === selCount);
        });
      }
      ['1', '2'].forEach(function (nq) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'wl-qty-btn'; b.dataset.count = nq; b.textContent = nq + numUnit;
        b.addEventListener('click', function () {
          selCount = nq; countCustom = false; numIn.value = ''; qtyField.hidden = true;
          syncSepticQty();
        });
        qtyBtns.appendChild(b);
      });
      countInputBtn = document.createElement('button');
      countInputBtn.type = 'button'; countInputBtn.className = 'wl-qty-btn';
      countInputBtn.dataset.count = 'input'; countInputBtn.textContent = '입력';
      countInputBtn.addEventListener('click', function () {
        countCustom = true; qtyField.hidden = false;
        if (numIn.value === '' && selCount) numIn.value = selCount;
        syncSepticQty();
        try { numIn.focus(); } catch (e) {}
      });
      qtyBtns.appendChild(countInputBtn);
      numIn.addEventListener('input', function () {
        var dq = String(numIn.value).replace(/[^0-9]/g, '');
        if (numIn.value !== dq) numIn.value = dq;
        selCount = ''; countCustom = true; syncSepticQty();
      });
      wlModalBody.appendChild(qtyBtns);
      wlModalBody.appendChild(qtyField);
      syncSepticQty();
      var selOpt = wlStripNum(col[optKey] || '');
      var grid3 = document.createElement('div'); grid3.className = 'wl-opt-grid';
      row.options.forEach(function (opt) {
        var optVal = wlStripNum(opt);
        var b = wlOptionButton(opt, selOpt === optVal, function () {
          selOpt = optVal;
          Array.prototype.forEach.call(grid3.children, function (el) { el.classList.toggle('on', el === b); });
        });
        grid3.appendChild(b);
      });
      wlModalBody.appendChild(grid3);
      showOk(function () {
        var nv;
        if (countCustom || String(numIn.value).trim() !== '') nv = String(numIn.value).replace(/[^0-9]/g, '');
        else nv = selCount;
        var patch = {}; patch[numKey] = nv; patch[optKey] = selOpt;
        wlCommitSpecial(ci, key, patch);
      }, function () {
        var patch = {}; patch[numKey] = ''; patch[optKey] = '';
        wlCommitSpecial(ci, key, patch);
      });

    } else if (row.type === 'special' && row.kind === 'roadWidth') {
      // v13: 도로폭 [2][3][4][5][6][입력] 한 줄 + 상태 [양호][보통][불량] 한 줄 (저장값 roadWidth='4', roadCond='양호' → 표시 '4m · 양호')
      var rwVal = String(col.roadWidth || '').trim();
      var rwSel = ['2', '3', '4', '5', '6'].indexOf(rwVal) >= 0 ? rwVal : '';
      var rwCustom = rwVal !== '' && !rwSel;
      var rwCond = wlStripNum(col.roadCond || '');
      if (['양호', '보통', '불량'].indexOf(rwCond) < 0) rwCond = '';
      var rwBtns = document.createElement('div'); rwBtns.className = 'wl-qty-btns cols-6 wl-road-btns';
      var rwField = document.createElement('div'); rwField.className = 'wl-qty-field wl-road-field'; rwField.hidden = !rwCustom;
      var rwIn = document.createElement('input'); rwIn.type = 'text'; rwIn.className = 'wl-road-input';
      rwIn.inputMode = 'decimal'; rwIn.autocomplete = 'off'; rwIn.spellcheck = false;
      rwIn.placeholder = '직접 입력 (예: 3.5)';
      rwIn.value = rwCustom ? rwVal : '';
      var rwUnit = document.createElement('span'); rwUnit.className = 'wl-qty-unit'; rwUnit.textContent = 'm';
      rwField.appendChild(rwIn); rwField.appendChild(rwUnit);
      var rwInputBtn = null;
      function syncRwBtns() {
        Array.prototype.forEach.call(rwBtns.children, function (b) {
          if (b === rwInputBtn) b.classList.toggle('on', rwCustom || rwIn.value.trim() !== '');
          else b.classList.toggle('on', !rwCustom && b.dataset.w === rwSel);
        });
      }
      ['2', '3', '4', '5', '6'].forEach(function (n) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'wl-qty-btn';
        b.dataset.w = n; b.textContent = n;
        b.addEventListener('click', function () {
          rwSel = n; rwCustom = false; rwIn.value = ''; rwField.hidden = true; syncRwBtns();
        });
        rwBtns.appendChild(b);
      });
      rwInputBtn = document.createElement('button'); rwInputBtn.type = 'button'; rwInputBtn.className = 'wl-qty-btn';
      rwInputBtn.dataset.w = 'input'; rwInputBtn.textContent = '입력';
      rwInputBtn.addEventListener('click', function () {
        rwCustom = true;
        rwField.hidden = false;
        if (rwIn.value === '' && rwSel) rwIn.value = rwSel;
        syncRwBtns();
        try { rwIn.focus(); } catch (e) {}
      });
      rwBtns.appendChild(rwInputBtn);
      rwIn.addEventListener('input', function () {
        var d = String(rwIn.value).replace(/[^0-9.]/g, '');
        if (rwIn.value !== d) rwIn.value = d;
        rwSel = ''; rwCustom = true; syncRwBtns();
      });
      wlModalBody.appendChild(rwBtns);
      wlModalBody.appendChild(rwField);
      syncRwBtns();
      var rwCondLbl = document.createElement('div'); rwCondLbl.className = 'wl-rec-label'; rwCondLbl.textContent = '도로 상태';
      wlModalBody.appendChild(rwCondLbl);
      var rwCondGrid = document.createElement('div'); rwCondGrid.className = 'wl-opt-grid cols-3 wl-road-cond';
      ['양호', '보통', '불량'].forEach(function (c) {
        var b = wlOptionButton(c, rwCond === c, function () {
          rwCond = c;
          Array.prototype.forEach.call(rwCondGrid.children, function (el) { el.classList.toggle('on', el === b); });
        });
        b.dataset.cond = c;
        rwCondGrid.appendChild(b);
      });
      wlModalBody.appendChild(rwCondGrid);
      showOk(function () {
        var nv;
        if (rwCustom || String(rwIn.value || '').trim() !== '') {
          nv = String(rwIn.value).replace(/[^0-9.]/g, '');
          var di = nv.indexOf('.');
          if (di >= 0) nv = nv.slice(0, di + 1) + nv.slice(di + 1).replace(/\./g, '');
          if (nv.charAt(0) === '.') nv = '0' + nv;
          nv = nv.replace(/\.+$/, '');
        } else {
          nv = rwSel;
        }
        wlCommitSpecial(ci, 'roadWidth', { roadWidth: nv, roadCond: rwCond });
      }, function () {
        wlCommitSpecial(ci, 'roadWidth', { roadWidth: '', roadCond: '' });
      });

    } else if (row.type === 'recv') {
      var curR = (col[key] && typeof col[key] === 'object') ? col[key] : { mat: '', st: '', note: '' };
      var selMat = curR.mat || ''; var selSt = curR.st || '';
      var legacyNote = curR.note || '';
      var mEA = String(legacyNote).match(/^\s*(\d+)\s*EA\s*$/i);
      var selQty = mEA ? mEA[1] : '';
      function optGrid(title, opts, getSel, setSel) {
        var lab = document.createElement('div'); lab.className = 'wl-rec-label'; lab.textContent = title; wlModalBody.appendChild(lab);
        var g = document.createElement('div'); g.className = 'wl-opt-grid';
        opts.forEach(function (opt) {
          var b = wlOptionButton(opt, getSel() === opt, function () {
            setSel(opt);
            Array.prototype.forEach.call(g.children, function (el) { el.classList.toggle('on', el === b); });
          });
          g.appendChild(b);
        });
        wlModalBody.appendChild(g);
      }
      optGrid('재질', WL_RECV_MATS, function () { return selMat; }, function (v) { selMat = v; });
      optGrid('상태', WL_RECV_STATES, function () { return selSt; }, function (v) { selSt = v; });
      // v8: 개수 [1][2][3][입력] + EA
      var qtyRow = document.createElement('div'); qtyRow.className = 'wl-qty-row';
      var qtyLab = document.createElement('div'); qtyLab.className = 'wl-rec-label'; qtyLab.textContent = '개수';
      qtyRow.appendChild(qtyLab);
      var qtyBtns = document.createElement('div'); qtyBtns.className = 'wl-qty-btns';
      var qtyField = document.createElement('div'); qtyField.className = 'wl-qty-field'; qtyField.hidden = true;
      var qtyIn = document.createElement('input'); qtyIn.type = 'text'; qtyIn.inputMode = 'numeric'; qtyIn.pattern = '[0-9]*';
      qtyIn.autocomplete = 'off'; qtyIn.spellcheck = false; qtyIn.placeholder = '개수';
      qtyIn.value = (selQty && ['1', '2', '3'].indexOf(selQty) < 0) ? selQty : '';
      if (qtyIn.value) qtyField.hidden = false;
      var qtyUnit = document.createElement('span'); qtyUnit.className = 'wl-qty-unit'; qtyUnit.textContent = 'EA';
      qtyField.appendChild(qtyIn); qtyField.appendChild(qtyUnit);
      var qtyInputBtn = null;
      function syncQtyBtns() {
        Array.prototype.forEach.call(qtyBtns.children, function (b) {
          if (b === qtyInputBtn) b.classList.toggle('on', qtyIn.value.trim() !== '' && ['1', '2', '3'].indexOf(selQty) < 0);
          else b.classList.toggle('on', b.dataset.qty === selQty);
        });
      }
      ['1', '2', '3'].forEach(function (q) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'wl-qty-btn'; b.dataset.qty = q; b.textContent = q;
        b.addEventListener('click', function () {
          selQty = q; qtyField.hidden = true; qtyIn.value = ''; syncQtyBtns();
        });
        qtyBtns.appendChild(b);
      });
      qtyInputBtn = document.createElement('button'); qtyInputBtn.type = 'button'; qtyInputBtn.className = 'wl-qty-btn'; qtyInputBtn.dataset.qty = 'input'; qtyInputBtn.textContent = '입력';
      qtyInputBtn.addEventListener('click', function () {
        qtyField.hidden = false;
        if (qtyIn.value === '' && ['1', '2', '3'].indexOf(selQty) >= 0) qtyIn.value = selQty;
        syncQtyBtns();
        try { qtyIn.focus(); } catch (e) {}
      });
      qtyBtns.appendChild(qtyInputBtn);
      qtyIn.addEventListener('input', function () {
        var d = String(qtyIn.value).replace(/[^0-9]/g, '');
        if (qtyIn.value !== d) qtyIn.value = d;
        selQty = d;
        syncQtyBtns();
      });
      qtyRow.appendChild(qtyBtns);
      qtyRow.appendChild(qtyField);
      wlModalBody.appendChild(qtyRow);
      syncQtyBtns();
      showOk(function () {
        var nt = '';
        if (selQty !== '') {
          var dg = String(selQty).replace(/[^0-9]/g, '');
          if (dg) nt = dg + 'EA';
        }
        if (!nt && legacyNote && !mEA) nt = legacyNote;
        var val = (selMat || selSt || nt) ? { mat: selMat, st: selSt, note: nt } : '';
        wlApplyValue(ci, key, val);
      }, function () { wlApplyValue(ci, key, ''); });
    }

    clearPointers();
    markModalOpen(wlModal);
  }
  wlModalCancel.addEventListener('click', function () { if (!modalClickAllowed(wlModal)) return; closeWlModal(); });
  wlModalOk.addEventListener('click', function () {
    if (!modalClickAllowed(wlModal)) return;
    var fn = wlModalCommit; var st = wlModalState;
    if (!fn) { closeWlModal(); return; }
    var nextKey = fn();
    closeWlModal();
    if (nextKey && st) openWorklogModal(st.ci, nextKey);
  });
  wlModalClear.addEventListener('click', function () {
    if (!modalClickAllowed(wlModal)) return;
    var fn = wlModalClearFn;
    closeWlModal();
    if (fn) fn();
  });
  wlModal.addEventListener('click', function (e) { if (e.target === wlModal && modalClickAllowed(wlModal)) closeWlModal(); });

  function openWorklogSettings() {
    if (!wl) loadWorklog();
    wlSetInspector.value = wl.header.inspector || 'HT';
    wlSetSurveyDate.value = wlLastSurveyDate || wl.header.surveyDate || wlToday();
    wlSetArea.value = wl.header.area || '';
    wlSetDistrict.value = wl.header.district || '';
    if (wlSetWorker) wlSetWorker.value = workerName;   // v26: 작업자
    if (wlSetAddrRadius) wlSetAddrRadius.value = String(wlAddrRadiusMm());   // v23
    if (wlSetDriveUrl) wlSetDriveUrl.value = getDriveBackupUrl();   // v25
    clearPointers();
    markModalOpen(wlSettingsModal);
  }
  wlSettingsBtn.addEventListener('click', openWorklogSettings);
  // v31: 상단 1줄 [설정(톱니)] — 작업일보를 열지 않아도 같은 설정 모달을 연다
  var settingsBtn = $('#settingsBtn');
  if (settingsBtn) settingsBtn.addEventListener('click', openWorklogSettings);
  wlSetCancel.addEventListener('click', function () { if (!modalClickAllowed(wlSettingsModal)) return; markModalClosed(wlSettingsModal); });
  wlSetOk.addEventListener('click', function () {
    if (!modalClickAllowed(wlSettingsModal)) return;
    wl.header.inspector = wlSetInspector.value.trim() || 'HT';
    var sd = wlSetSurveyDate.value.trim() || wlLastSurveyDate || wlToday();
    wl.header.surveyDate = sd;
    wlLastSurveyDate = sd;
    wl.header.area = wlSetArea.value.trim();
    wl.header.district = wlSetDistrict.value.trim();
    if (wlSetWorker) setWorkerName(wlSetWorker.value);   // v26: 작업자 영구 저장 (조사자 HT와 별도)
    if (wlSetAddrRadius) {
      var rv = parseFloat(String(wlSetAddrRadius.value).replace(',', '.'));
      wl.header.addrRadiusMm = (isFinite(rv) && rv >= 0) ? rv : WL_ADDR_RADIUS_MM_DEFAULT;
    }
    if (wlSetDriveUrl) setDriveBackupUrl(wlSetDriveUrl.value);   // v25: 드라이브 백업 주소 영구 저장
    saveWorklog();
    markModalClosed(wlSettingsModal);
    renderWorklog();
    vibrate(8);
  });
  wlSettingsModal.addEventListener('click', function (e) { if (e.target === wlSettingsModal && modalClickAllowed(wlSettingsModal)) markModalClosed(wlSettingsModal); });
  // v27: 사용방법 모달 (100% 오프라인 · 스크롤 · < 뒤로가기 연동)
  function openWlHelp() {
    if (!wlHelpModal) return;
    if (wlHelpBody) wlHelpBody.scrollTop = 0;
    markModalOpen(wlHelpModal);
  }
  function closeWlHelp() {
    if (wlHelpModal && !wlHelpModal.hidden) markModalClosed(wlHelpModal);
  }
  if (wlHelpBtn) wlHelpBtn.addEventListener('click', function () {
    if (!modalClickAllowed(wlSettingsModal)) return;
    openWlHelp();
  });
  if (wlHelpClose) wlHelpClose.addEventListener('click', function () {
    if (!modalClickAllowed(wlHelpModal)) return;
    closeWlHelp();
  });
  if (wlHelpModal) wlHelpModal.addEventListener('click', function (e) {
    if (e.target === wlHelpModal && modalClickAllowed(wlHelpModal)) closeWlHelp();
  });
  // v25: [백업 파일 복원 (.json)] — 파일 고르기 → 확인 모달 → 덮어쓰기 복원
  if (wlRestoreBtn) wlRestoreBtn.addEventListener('click', function () {
    if (!modalClickAllowed(wlSettingsModal)) return;
    if (wlRestoreInput) wlRestoreInput.click();
  });
  if (wlRestoreInput) wlRestoreInput.addEventListener('change', function () {
    var f = wlRestoreInput.files && wlRestoreInput.files[0];
    wlRestoreInput.value = '';
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      var data = null;
      try { data = JSON.parse(String(reader.result || '')); } catch (e) { data = null; }
      if (!data || typeof data !== 'object' || !(data.app === 'pdf-mark' || Array.isArray(data.annotations))) {
        showInfo('복원할 수 없어요', '배수설비 백업 파일(.json)이 아니에요.');
        return;
      }
      openRestoreConfirm(data);
    };
    reader.onerror = function () { showInfo('복원할 수 없어요', '파일을 읽지 못했어요.'); };
    reader.readAsText(f);
  });

  function wlHeaderCsvValue(key, col) {
    var v = col[key];
    if (typeof v === 'string' && v.trim() !== '') return v;
    if (key === 'inspector') return wl.header.inspector || 'HT';
    if (key === 'surveyDate') return wlLastSurveyDate || wl.header.surveyDate || wlToday();
    return wl.header[key] || '';
  }
  function wlCsvQuote(v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function buildWorklogCsv() {
    if (!wl) loadWorklog();
    var cols = wl.cols;
    var lines = [];
    lines.push(['항목'].concat(cols.map(function (col, ci) { return col.serial || wlAutoSerial(ci); })));
    lines.push(['조사자'].concat(cols.map(function (col) { return wlHeaderCsvValue('inspector', col); })));
    lines.push(['조사일자'].concat(cols.map(function (col) { return col.surveyDate || wlHeaderCsvValue('surveyDate', col); })));
    lines.push(['처리구역'].concat(cols.map(function (col) { return wlHeaderCsvValue('area', col); })));
    lines.push(['처리분구'].concat(cols.map(function (col) { return wlHeaderCsvValue('district', col); })));
    wlAllRows().forEach(function (row) {
      if (row.key === 'serial' || row.key === 'surveyDate') return;
      var label = row.csvLabel || row.label;
      lines.push([label].concat(cols.map(function (col, ci) { return wlCsvValue(row, col, ci); })));
    });
    // v21 #3: 사진 번호 — 전경사진 / 정화조사진 (파일명에서 .jpg 를 뺀 이름, 여러 장이면 ', '로 나열)
    loadPhotoCounts();
    lines.push(['전경사진'].concat(cols.map(function (col, ci) {
      return photoFileNameList(String(col.serial || wlAutoSerial(ci) || '').trim(), 'A');
    })));
    lines.push(['정화조사진'].concat(cols.map(function (col, ci) {
      return photoFileNameList(String(col.serial || wlAutoSerial(ci) || '').trim(), 'B');
    })));
    return lines.map(function (row) { return row.map(wlCsvQuote).join(','); }).join('\r\n') + '\r\n';
  }
  function downloadWorklogCsv() {
    if (!wl) loadWorklog();
    var csv = '\ufeff' + buildWorklogCsv();
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var fname = exportFileNames(timestampName()).csv;
    downloadBlob(blob, fname);
    toast('CSV 저장 완료');
  }

  // ── v8: PDF 넘버링 ↔ 작업일보 일련번호 자동 연동 / 도곽박스 도엽번호 ──────
  function wlColEmpty(col) {
    var keys = Object.keys(col);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === 'surveyDate' || k === 'manual') continue;
      var v = col[k];
      if (Array.isArray(v)) { if (v.length) return false; }
      else if (v && typeof v === 'object') { if (wlRecvText(v)) return false; }
      else if (v != null && String(v).trim() !== '') return false;
    }
    return true;
  }
  function wlFindEmptyColIndex() {
    for (var i = 0; i < wl.cols.length; i++) if (wlColEmpty(wl.cols[i])) return i;
    return -1;
  }
  function wlLinkNumbering() {
    if (!wl) loadWorklog();
    var labels = {};
    var addrs = {};
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type === 'number' && a.text && a.sheetLabel) labels[a.text] = a.sheetLabel;
      if (a.type === 'number' && a.text && a.roadAddr) addrs[a.text] = a.roadAddr;   // v23: 자동 입력 도로명 주소
    }
    var exists = {};
    wl.cols.forEach(function (c) { if (c.serial) exists[c.serial] = true; });
    var unlinked = [];
    annotations.forEach(function (a) {
      if (a.type === 'number' && a.text && !exists[a.text] && unlinked.indexOf(a.text) < 0) unlinked.push(a.text);
    });
    var changed = false;
    wl.cols.forEach(function (c) {
      if (c.serial && labels[c.serial] && !c.mapNo) { c.mapNo = labels[c.serial]; changed = true; }
      if (autoFillOn() && c.serial && addrs[c.serial] && String(c.roadAddr || '').trim() === '') {
        c.roadAddr = addrs[c.serial]; changed = true;
      }
    });
    unlinked.forEach(function (txt) {
      // 1) 자동 일련번호 자리(빈 serial, 자리값이 같은 열) → 2) 완전 빈 열 → 3) 새 열
      var ci = -1;
      for (var j = 0; j < wl.cols.length; j++) {
        if (!wl.cols[j].serial && wlAutoSerial(j) === txt) { ci = j; break; }
      }
      if (ci < 0) ci = wlFindEmptyColIndex();
      if (ci < 0) { wl.cols.push(wlNewCol()); ci = wl.cols.length - 1; }
      wl.cols[ci].serial = txt;
      exists[txt] = true;
      if (labels[txt] && !wl.cols[ci].mapNo) wl.cols[ci].mapNo = labels[txt];
      if (autoFillOn() && addrs[txt] && String(wl.cols[ci].roadAddr || '').trim() === '') wl.cols[ci].roadAddr = addrs[txt];
      changed = true;
    });
    var target = -1;
    var lp = numbering.lastPlaced;
    if (lp != null && lp !== '') {
      wl.cols.forEach(function (c, ci) {
        if (c.serial === lp || (!c.serial && wlAutoSerial(ci) === lp)) target = ci;
      });
    }
    if (changed) saveWorklog();
    return target;
  }
  function wlScrollToCol(ci) {
    if (ci < 0 || !wlTable) return;
    var td = wlTable.querySelector('.wl-td[data-col="' + ci + '"]');
    if (!td) return;
    var label = wlTable.querySelector('.wl-rowlabel');
    var lw = label ? label.getBoundingClientRect().width : 104;
    var tdR = td.getBoundingClientRect();
    var scR = wlScroll.getBoundingClientRect();
    var visibleLeft = scR.left + lw + 2, visibleRight = scR.right - 2;
    var max = Math.max(0, wlScroll.scrollWidth - wlScroll.clientWidth);
    if (tdR.left < visibleLeft) wlScroll.scrollLeft = Math.max(0, Math.min(max, wlScroll.scrollLeft + (tdR.left - visibleLeft - 4)));
    else if (tdR.right > visibleRight) wlScroll.scrollLeft = Math.max(0, Math.min(max, wlScroll.scrollLeft + (tdR.right - visibleRight + 4)));
  }

  // ── v9: 넘버링(ownerNum) 기준 작업일보 자동 입력 ─────────────────────────
  //  · 심볼: 3.화장실(정화조/수거식), 4.정화조, 10.대문, 11.마당수도, 12.처마설치, 받이 3종
  //  · 글자: 13.비고(목록 9개) / 14.특이사항(그 외 글자)
  //  · 사용자가 직접 고친 칸(manual)은 절대 덮어쓰지 않는다.
  function wlNormAutoVal(v) {
    if (Array.isArray(v)) return v.map(wlStripNum).filter(function (x) { return x !== ''; });
    if (v && typeof v === 'object') return { mat: v.mat || '', st: v.st || '', note: v.note || '' };
    return v == null ? '' : String(v);
  }
  function wlAutoValEq(a, b) { return JSON.stringify(wlNormAutoVal(a)) === JSON.stringify(wlNormAutoVal(b)); }
  function wlAutoFillForCol(ci) {
    if (!autoFillOn()) return false;   // v14: 수동 모드에서는 심볼·글자 자동입력 안 함 (저장된 값 유지)
    var col = wl.cols[ci];
    if (!col) return false;
    var S = String(col.serial || '').trim();
    if (!S) return false;
    var hasNum = false, mine = [];
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type === 'number' && a.text === S) hasNum = true;
      if (a.ownerNum === S) mine.push(a);
    }
    if (!hasNum) return false;
    var symCount = {}, texts = [];
    for (var j = 0; j < mine.length; j++) {
      var an = mine[j];
      if (an.type === 'symbol') {
        symCount[an.sym] = (symCount[an.sym] || 0) + 1;
      } else if (an.type === 'text') {
        var t = String(an.text == null ? '' : an.text).trim();
        if (!t || t === S) continue;
        if (wlIsExcludedText(t)) continue;   // v11: 부속·창고·VH·컨테이너·추정관로·자연방류·자연배수·자연수로 제외
        if (texts.indexOf(t) < 0) texts.push(t);
      }
    }
    var manual = wlManualOf(col);
    var changed = false;
    function put(key, val) {
      if (wlAutoValEq(col[key], val)) return;
      col[key] = val;
      changed = true;
    }
    var hasSq = (symCount.sqx || 0) > 0, hasHatch = (symCount.hatch || 0) > 0;
    if (!manual.toilet) put('toilet', (hasSq && hasHatch) ? ['병용'] : hasSq ? ['수세'] : hasHatch ? ['수거'] : []);
    if (!manual.septic) {
      if (hasSq) { put('septicCount', '1'); put('septic', '단독'); }
      else { put('septicCount', ''); put('septic', ''); }
    }
    if (!manual.gate) put('gate', (symCount.gate || 0) > 0 ? '유' : '무');
    if (!manual.yardTap) put('yardTap', (symCount.valve || 0) > 0 ? '유' : '무');
    if (!manual.eaves) {
      var tapNow = wlStripNum(col.yardTap || '');
      put('eaves', tapNow === '유' ? '무' : (tapNow === '무' ? '-' : ''));
    }
    var basins = [['oseu', 'cx'], ['jipseu', 'jipsu'], ['usu', 'slash']];
    for (var b = 0; b < basins.length; b++) {
      if (manual[basins[b][0]]) continue;
      var n = symCount[basins[b][1]] || 0;
      put(basins[b][0], n > 0 ? { mat: 'PE', st: '양호', note: n + 'EA' } : '');
    }
    var noteFound = [], otherFound = [];
    for (var k = 0; k < texts.length; k++) {
      var tk = wlStripNum(texts[k]).trim();
      // v12: '저지대'가 들어간 글자(저지대·저지대2m·저지대 1.5m…)는 13.비고 '저지대-(M)'로만 (중복 제거, 14.특이사항에 넣지 않음)
      if (tk.indexOf('저지대') >= 0) { if (noteFound.indexOf('저지대-(M)') < 0) noteFound.push('저지대-(M)'); }
      else if (WL_NOTE_OPTS.indexOf(tk) >= 0) { if (noteFound.indexOf(tk) < 0) noteFound.push(tk); }
      else if (otherFound.indexOf(texts[k]) < 0) otherFound.push(texts[k]);
    }
    if (!manual.notes) put('notes', noteFound);
    if (!manual.special) put('special', otherFound.join(', '));
    return changed;
  }
  function wlAutoFillAll() {
    if (!wl || !autoFillOn()) return false;
    var changed = false;
    for (var i = 0; i < wl.cols.length; i++) if (wlAutoFillForCol(i)) changed = true;
    if (changed) saveWorklog();
    return changed;
  }

  function setWorklogOpen(open) {
    open = !!open;
    if (open === worklogOpen) return;
    worklogOpen = open;
    closeTrayPopup();   // v22
    if (!wlModal.hidden) closeWlModal();
    if (!wlSettingsModal.hidden) markModalClosed(wlSettingsModal);
    if (wlHelpModal && !wlHelpModal.hidden) closeWlHelp();
    if (!wlRowModal.hidden) markModalClosed(wlRowModal);
    if (wlDelColModal && !wlDelColModal.hidden) closeWlDelColModal();
    if (!wlDelRowModal.hidden) closeWlDelRowModal();
    cancelWlCopy();
    if (open) {
      worklogView.hidden = false;
      worklogBtnLabel.textContent = docMode === 'dxf' ? '도면' : 'PDF';
      worklogBtn.classList.add('on');
      var target = wlLinkNumbering();
      wlAutoFillAll();
      renderWorklog();
      if (target >= 0) wlScrollToCol(target);
    } else {
      worklogView.hidden = true;
      worklogBtnLabel.textContent = '작업일보';
      worklogBtn.classList.remove('on');
      draw();
    }
    updateFindBtn();   // v21: 작업일보가 열리면 [찾기] 숨김, 닫히면 다시 표시
    ensureBackGuard();   // v23: 작업일보 열기·닫기 어느 경로든 뒤로가기 보호 항목 유지
  }
  // v21 #1A: 작업일보 세대(일련번호) 열 머리글 꾹 → 작업일보 닫고 도면의 그 번호로 이동
  function wlHeaderJump(ci) {
    var text = '';
    if (wl && wl.cols && wl.cols[ci]) text = String(wl.cols[ci].serial || wlAutoSerial(ci) || '').trim();
    if (!text) return;
    setWorklogOpen(false);
    jumpToNumber(text);
  }
  worklogBtn.addEventListener('click', function () { setWorklogOpen(!worklogOpen); });

  // ── 리사이즈 ───────────────────────────────────────────────────────────
  var resizeTimer = null;
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      positionTrayPopup();   // v22
      if (!hasDoc()) { draw(); return; }
      if (!fitted) fitView();
      clampView();
      draw();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { scheduleSharpen(SHARPEN_DELAY); }, 80);
    }).observe(stage);
  } else {
    window.addEventListener('resize', function () {
      positionTrayPopup();   // v22
      if (hasDoc()) { clampView(); draw(); scheduleSharpen(SHARPEN_DELAY); }
    });
  }

  // ── IndexedDB: 최근 연 PDF 자동 복원 ───────────────────────────────────
  var IDB_NAME = 'pdfmark-db', IDB_STORE = 'files', IDB_KEY = 'lastPdf';
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
      var req;
      try { req = indexedDB.open(IDB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () { try { if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE); } catch (e) {} };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('idb blocked')); };
    });
  }
  function idbGetLastPdf() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var rq = tx.objectStore(IDB_STORE).get(IDB_KEY);
          rq.onsuccess = function () { resolve(rq.result || null); };
          rq.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    }).catch(function () { return null; });
  }
  function idbSavePdf(bytes, name, size, kind) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var buf = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset || 0, (bytes.byteOffset || 0) + bytes.byteLength) : bytes;
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put({ name: name, size: size || bytes.length, kind: kind || 'pdf', bytes: buf, savedAt: Date.now() }, IDB_KEY);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { console.warn('IndexedDB 저장 실패(용량 등)', tx.error); resolve(false); };
          tx.onabort = function () { console.warn('IndexedDB 저장 중단(용량 등)', tx.error); resolve(false); };
        } catch (e) { console.warn('IndexedDB 저장 불가', e); resolve(false); }
      });
    }).catch(function (e) { console.warn('IndexedDB 열기 실패', e); return false; });
  }
  function idbDeleteLastPdf() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(IDB_KEY);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    }).catch(function () { return false; });
  }
  function restoreLastPdf() {
    if (lastPdfRestoring) return Promise.resolve(false);
    lastPdfRestoring = true;
    return idbGetLastPdf().then(function (rec) {
      if (!rec || !rec.bytes) { lastPdfRestoring = false; return false; }
      var bytes = (rec.bytes instanceof Uint8Array) ? rec.bytes : new Uint8Array(rec.bytes);
      if (!bytes.length) { lastPdfRestoring = false; return false; }
      setBusy(true, '최근 도면 여는 중…');
      var isDxf = (rec.kind === 'dxf') || (rec.kind == null && /\.dxf$/i.test(String(rec.name || '')));
      var opening = isDxf
        ? openDxfBytes(bytes, rec.name || 'drawing.dxf', rec.size || bytes.length, false)
        : openPdfBytes(bytes, rec.name || 'drawing.pdf', rec.size || bytes.length, false);
      return opening
        .then(function () { lastPdfRestoring = false; return true; })
        .catch(function (err) {
          console.warn('저장된 도면 열기 실패', err);
          lastPdfRestoring = false;
          setBusy(false);
          toast('저장된 도면을 열지 못했어요');
          try { idbDeleteLastPdf(); } catch (e) {}
          return false;
        });
    }, function () { lastPdfRestoring = false; return false; });
  }

  // ── v7: 최초 1회 PIN 잠금 (SHA-256 해시 비교 · 클라이언트 정적 문지기) ──
  var PIN_UNLOCK_KEY = 'pdfMarkupPinUnlocked_v1';
  var PIN_HASH_HEX = 'a0bd94956b9f42cde97b95b10ad65bbaf2a8d87142caf819e4c099ed75126d72';
  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256HexSync(str) {
    function utf8(s) {
      var out = [];
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 63)); }
        else if (c < 0xD800 || c >= 0xE000) { out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
        else {
          i++; var c2 = s.charCodeAt(i);
          var cp = 0x10000 + (((c & 0x3FF) << 10) | (c2 & 0x3FF));
          out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        }
      }
      return out;
    }
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bytes = utf8(String(str));
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
               (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] = ((bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3]) >>> 0;
      }
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(function (x) { return ('00000000' + x.toString(16)).slice(-8); }).join('');
  }
  function pinDigestHex(input, cb) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      try {
        window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)).then(function (buf) {
          var arr = new Uint8Array(buf), hex = '';
          for (var i = 0; i < arr.length; i++) hex += ('0' + arr[i].toString(16)).slice(-2);
          cb(hex);
        }, function () { cb(sha256HexSync(input)); });
        return;
      } catch (e) {}
    }
    cb(sha256HexSync(input));
  }
  function initPinLock() {
    var unlocked = false;
    try { unlocked = localStorage.getItem(PIN_UNLOCK_KEY) === '1'; } catch (e) {}
    if (unlocked) { pinLock.hidden = true; pinLock.style.display = 'none'; return; }
    pinLock.hidden = false;
    pinLock.style.display = '';
    pinError.hidden = true;
    pinInput.value = '';
  }
  function submitPin() {
    if (pinLock.hidden) return;
    var val = String(pinInput.value || '').replace(/[^0-9]/g, '').slice(0, 4);
    pinInput.value = val;
    pinDigestHex(val, function (hex) {
      if (hex === PIN_HASH_HEX) {
        try { localStorage.setItem(PIN_UNLOCK_KEY, '1'); } catch (e) {}
        pinError.hidden = true;
        pinLock.hidden = true;
        pinLock.style.display = 'none';
        try { pinInput.blur(); } catch (e) {}
        updateFindBtn();
        vibrate(12);
      } else {
        pinError.hidden = false;
        pinError.textContent = '비밀번호가 올바르지 않습니다';
        var card = pinLock.querySelector('.pin-card');
        if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
        try { pinInput.focus(); pinInput.select(); } catch (e) {}
        vibrate(30);
      }
    });
  }
  pinInput.addEventListener('input', function () {
    var v = String(pinInput.value || '').replace(/[^0-9]/g, '').slice(0, 4);
    if (pinInput.value !== v) pinInput.value = v;
    if (!pinError.hidden) pinError.hidden = true;
  });
  pinInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submitPin(); } });
  pinOk.addEventListener('click', function (e) { e.preventDefault(); submitPin(); });

  // ══════════════════════════════════════════════════════════════════════════
  // v21 #1: 번호 검색 → 도면 바로 이동 (찾기 버튼 / 작업일보 머리글 꾹)
  // ══════════════════════════════════════════════════════════════════════════
  var WL_HEADER_HOLD_MS = 450;         // 작업일보 세대 열 머리글 꾹 누르기 (ms)
  var SEARCH_PULSE_MS = 2500;          // 빨간 펄스 링 표시 시간 (ms)
  var SEARCH_READABLE_TEXT_PX = 13;    // 번호 글자가 이보다 작으면 확대해서 이동 (CSS px)
  var SEARCH_COMFORT_TEXT_PX = 18;     // 확대해서 갈 때의 번호 글자 크기 (CSS px)
  var SEARCH_JUMP_MS = 320;            // 화면 이동 애니메이션 (ms)
  var searchMatches = [];              // 현재 입력과 일치하는 번호 주석들
  var searchSelUid = null;             // 선택된(칩) 번호 uid
  var searchPulse = null;              // { uid, text, page, x, y, start, until }
  var searchPulseRaf = 0;
  var searchPulseDraws = 0;            // 테스트용: 링을 실제로 그린 횟수
  var searchLastJump = null;           // 테스트용: 마지막 이동 정보
  var searchJumpAnim = null;           // 진행 중인 이동 애니메이션 { raf, ann }

  function normalizeNumberQuery(q) { return String(q == null ? '' : q).trim().toUpperCase(); }
  function numberSearchMatches(a, q) {
    q = normalizeNumberQuery(q);
    if (!q || !a || a.type !== 'number' || !a.text) return false;
    var t = normalizeNumberQuery(a.text);
    if (t === q) return true;
    if (/^[0-9]+$/.test(q)) {
      var n = parseInt(q, 10);
      if (typeof a.num === 'number' && a.num === n) return true;
      var m = t.match(/([0-9]+)$/);
      return !!(m && parseInt(m[1], 10) === n);
    }
    // HT-17 처럼 자릿수가 달라도 머리말·번호가 같으면 일치 (대소문자 무시)
    var mq = q.match(/^(.*?)([0-9]+)$/), mt = t.match(/^(.*?)([0-9]+)$/);
    if (mq && mt && mq[1] === mt[1] && parseInt(mq[2], 10) === parseInt(mt[2], 10)) return true;
    return false;
  }
  function findSearchMatches(q) {
    var out = [];
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (numberSearchMatches(a, q)) out.push(a);
    }
    out.sort(function (x, y) { return (x.page === pageNum ? 0 : 1) - (y.page === pageNum ? 0 : 1); });
    return out;
  }
  function searchChipLabel(a) {
    return a.sheetLabel ? (a.text + ' · ' + a.sheetLabel) : String(a.text);
  }
  function updateSearchModalUI() {
    var q = searchInput ? searchInput.value : '';
    searchMatches = q.trim() ? findSearchMatches(q) : [];
    var still = false;
    for (var i = 0; i < searchMatches.length; i++) if (searchMatches[i].uid === searchSelUid) still = true;
    if (!still) searchSelUid = searchMatches.length ? searchMatches[0].uid : null;
    if (searchChips) {
      searchChips.innerHTML = '';
      searchChips.hidden = searchMatches.length === 0;
      searchMatches.slice(0, 6).forEach(function (a) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'search-chip' + (a.uid === searchSelUid ? ' on' : '');
        b.dataset.uid = a.uid;
        b.textContent = searchChipLabel(a);
        b.addEventListener('click', function () {
          searchSelUid = a.uid;
          updateSearchModalUI();
          vibrate(8);
        });
        searchChips.appendChild(b);
      });
    }
    if (searchHint) {
      if (!q.trim()) searchHint.textContent = '번호를 입력하면 도면에서 찾아 이동합니다';
      else if (!searchMatches.length) searchHint.textContent = '일치하는 번호가 없어요';
      else searchHint.textContent = '번호를 고르고 [이동]을 누르세요';
    }
    if (searchGo) searchGo.disabled = !searchSelUid;
  }
  function openSearchModal() {
    if (!hasDoc() || !searchModal) return;
    clearPointers();
    searchInput.value = '';
    searchSelUid = null;
    searchMatches = [];
    updateSearchModalUI();
    markModalOpen(searchModal);
    // 자동 포커스 없음 — 입력칸을 직접 탭할 때만 키보드가 올라온다 (v10 방식 유지)
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) {}
  }
  function closeSearchModal() {
    if (searchModal && !searchModal.hidden) markModalClosed(searchModal);
    searchMatches = []; searchSelUid = null;
  }
  function searchSelectedAnn() {
    if (searchSelUid) { var a = findAnnByUid(searchSelUid); if (a) return a; }
    return searchMatches.length ? searchMatches[0] : null;
  }
  function gotoSearchTarget() {
    if (!modalClickAllowed(searchModal)) return;
    var a = searchSelectedAnn();
    if (!a) { toast('일치하는 번호가 없어요'); return; }
    closeSearchModal();
    jumpToNumberAnn(a);
  }
  function findNumberAnnByText(text) {
    var q = normalizeNumberQuery(text);
    if (!q) return null;
    var other = null;
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type !== 'number' || !a.text) continue;
      if (normalizeNumberQuery(a.text) !== q) continue;
      if (a.page === pageNum) return a;
      if (!other) other = a;
    }
    return other;
  }
  // 작업일보 머리글 꾹 등 — 번호 글자로 바로 이동
  function jumpToNumber(text) {
    var a = findNumberAnnByText(text);
    if (!a) { toast(String(text == null ? '' : text) + ' 번호를 찾을 수 없어요'); return false; }
    jumpToNumberAnn(a);
    return true;
  }
  function searchTargetScale() {
    var floor = SEARCH_READABLE_TEXT_PX / curNumberSize();
    if (view.scale >= floor) return view.scale;   // 이미 읽을 만큼 확대돼 있으면 배율은 그대로 둔다
    return clamp(SEARCH_COMFORT_TEXT_PX / curNumberSize(), minScale(), maxScale());
  }
  function jumpToNumberAnn(a) {
    if (!a) return;
    if (a.page !== pageNum) {
      // 다른 쪽의 번호면 그 쪽을 먼저 연 다음 같은 이동을 한다
      pageNum = a.page;
      if (pageSelect) pageSelect.value = String(pageNum);
      loadPage(pageNum).then(function () { draw(); startNumberJump(a); });
      return;
    }
    startNumberJump(a);
  }
  function cancelNumberJump() {
    if (searchJumpAnim) { cancelAnimationFrame(searchJumpAnim.raf); searchJumpAnim = null; }
  }
  function startNumberJump(a) {
    cancelNumberJump();
    var s = cssSize();
    if (!s.w || !s.h) return;
    var from = { scale: view.scale, tx: view.tx, ty: view.ty };
    var sc = searchTargetScale();
    var toTx = s.w / 2 - a.x * sc, toTy = s.h / 2 - a.y * sc;
    var pw = pageW * sc, ph = pageH * sc;
    if (pw <= s.w) toTx = (s.w - pw) / 2; else toTx = clamp(toTx, s.w - pw, 0);
    if (ph <= s.h) toTy = (s.h - ph) / 2; else toTy = clamp(toTy, s.h - ph, 0);
    searchLastJump = { text: a.text, uid: a.uid, page: a.page, scaleBefore: from.scale, scaleAfter: sc, at: performance.now() };
    var t0 = performance.now();
    var anim = { raf: 0, ann: a };
    searchJumpAnim = anim;
    function step(now) {
      if (searchJumpAnim !== anim) return;
      var p = Math.min(1, Math.max(0, (now - t0) / SEARCH_JUMP_MS));   // v29: rAF 타임스탬프가 t0 보다 살짝 먼저일 수 있어 p<0 → 음수 배율 방지
      var e = 1 - Math.pow(1 - p, 3);
      view.scale = from.scale + (sc - from.scale) * e;
      view.tx = from.tx + (toTx - from.tx) * e;
      view.ty = from.ty + (toTy - from.ty) * e;
      draw();
      if (p < 1) { anim.raf = requestAnimationFrame(step); return; }
      searchJumpAnim = null;
      onViewChanged();
      saveViewSoon();
      startSearchPulse(a);
      toast(a.text + ' 위치로 이동했어요');
    }
    anim.raf = requestAnimationFrame(step);
  }
  function startSearchPulse(a) {
    if (!a) return;
    var now = performance.now();
    searchPulse = { uid: a.uid, text: a.text, page: a.page, x: a.x, y: a.y, start: now, until: now + SEARCH_PULSE_MS };
    if (searchPulseRaf) { cancelAnimationFrame(searchPulseRaf); searchPulseRaf = 0; }
    var last = 0;
    function tick(now2) {
      searchPulseRaf = 0;
      if (!searchPulse) return;
      if (performance.now() >= searchPulse.until) { searchPulse = null; draw(); return; }
      // ~30fps 로만 다시 그린다 (전체 draw 부담 줄임)
      if (!last || now2 - last >= 30) { last = now2; draw(); }
      searchPulseRaf = requestAnimationFrame(tick);
    }
    draw();
    searchPulseRaf = requestAnimationFrame(tick);
  }
  // 빨간 펄스 링 — 화면 오버레이 전용 (PDF·DXF 저장에 넣지 않는다)
  function drawSearchPulse(ctx) {
    if (!searchPulse) return;
    var a = searchPulse.uid ? findAnnByUid(searchPulse.uid) : null;
    if (a && a.page !== searchPulse.page) return;
    var px = a ? a.x : searchPulse.x, py = a ? a.y : searchPulse.y;
    var b = a ? getNumberBox(a) : { x: px - 2, y: py - 1, w: 4, h: 2 };
    var sc = view.scale || 1;
    var now = performance.now();
    var base = jumpHighlightRadius(b, sc);   // v27: 조사완료 넘버링 원과 같은 반지름 공식
    var ph = ((now - searchPulse.start) % 850) / 850;
    ctx.save();
    var rOut = base + (10 / sc) * ph;
    ctx.beginPath();
    ctx.arc(px, py, rOut, 0, Math.PI * 2);
    ctx.lineWidth = 2.6 / sc;
    ctx.strokeStyle = 'rgba(239, 68, 68, ' + (0.75 * (1 - ph)).toFixed(3) + ')';
    ctx.stroke();
    var rIn = base * (1 + 0.08 * Math.sin(ph * Math.PI * 2));
    ctx.beginPath();
    ctx.arc(px, py, rIn, 0, Math.PI * 2);
    ctx.lineWidth = 3.2 / sc;
    ctx.strokeStyle = 'rgba(239, 68, 68, ' + (0.95 - 0.35 * ph).toFixed(3) + ')';
    ctx.stroke();
    ctx.restore();
    searchPulseDraws++;
  }
  if (findBtn) findBtn.addEventListener('click', function () { openSearchModal(); });
  if (searchInput) searchInput.addEventListener('input', updateSearchModalUI);
  if (searchInput) searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); if (searchGo && !searchGo.disabled) searchGo.click(); }
  });
  if (searchCancel) searchCancel.addEventListener('click', function () { if (!modalClickAllowed(searchModal)) return; closeSearchModal(); });
  if (searchGo) searchGo.addEventListener('click', gotoSearchTarget);
  if (searchModal) searchModal.addEventListener('click', function (e) { if (e.target === searchModal && modalClickAllowed(searchModal)) closeSearchModal(); });

  // ══════════════════════════════════════════════════════════════════════════
  // v21 #2: 다음 번호를 찍기 전, 이전 번호 사진이 2장 미만이면 확인창
  // ══════════════════════════════════════════════════════════════════════════
  var pendingNumberPlace = null;   // { p:{x,y}, prev:'HT-003' }
  function photoWarnBody(prev) {
    var c = photoCountFor(prev);
    if (c.total === 0) return prev + ' 사진이 0장입니다.';
    return prev + ' 사진이 ' + c.total + '장입니다. (전경 ' + c.A + ' · 정화조 ' + c.B + ')';
  }
  function maybePlaceNumberChecked(p) {
    loadPhotoCounts();
    var prev = numbering.lastPlaced;
    if (prev == null || prev === '') { placeNumber(p); return; }
    var c = photoCountFor(prev);
    if (c.total >= PHOTO_SHORT_MIN) { placeNumber(p); return; }
    pendingNumberPlace = { p: { x: p.x, y: p.y }, prev: String(prev) };
    openModalLater(function () { openPhotoWarnModal(); });
  }
  function openPhotoWarnModal() {
    if (!pendingNumberPlace || !photoWarnModal) return;
    clearPointers();
    photoWarnMsg.textContent = photoWarnBody(pendingNumberPlace.prev);
    markModalOpen(photoWarnModal);
  }
  function closePhotoWarnModal() {
    if (photoWarnModal && !photoWarnModal.hidden) markModalClosed(photoWarnModal);
  }
  function cancelPhotoWarn() {
    pendingNumberPlace = null;
    closePhotoWarnModal();
  }
  function shootPrevFromWarn() {
    var prev = pendingNumberPlace ? pendingNumberPlace.prev : null;
    pendingNumberPlace = null;
    closePhotoWarnModal();
    if (prev != null) openPhotoModal(prev);   // 이전 번호(HT-003)를 대상으로 사진 촬영 창
  }
  function continuePhotoWarn() {
    var pend = pendingNumberPlace;
    pendingNumberPlace = null;
    closePhotoWarnModal();
    if (pend && pend.p) placeNumber(pend.p);   // 탭한 그 좌표에 다음 번호를 찍는다
  }
  if (photoWarnCancel) photoWarnCancel.addEventListener('click', function () { if (!modalClickAllowed(photoWarnModal)) return; cancelPhotoWarn(); });
  if (photoWarnShoot) photoWarnShoot.addEventListener('click', function () { if (!modalClickAllowed(photoWarnModal)) return; shootPrevFromWarn(); });
  if (photoWarnGo) photoWarnGo.addEventListener('click', function () { if (!modalClickAllowed(photoWarnModal)) return; continuePhotoWarn(); });
  if (photoWarnModal) photoWarnModal.addEventListener('click', function (e) { if (e.target === photoWarnModal && modalClickAllowed(photoWarnModal)) cancelPhotoWarn(); });

  // ══════════════════════════════════════════════════════════════════════════
  // v21 #3: CSV 사진 번호 (전경사진 / 정화조사진)
  // ══════════════════════════════════════════════════════════════════════════
  function photoFileNameList(house, kind) {
    if (!house) return '';
    var c = photoCountFor(house);
    var n = kind === 'A' ? c.A : c.B;
    var names = [];
    for (var i = 1; i <= n; i++) names.push(house + '-' + kind + (i > 1 ? String(i) : ''));
    return names.join(', ');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // v21 #4: 방금 찍은 사진 2초 썸네일 미리보기
  // ══════════════════════════════════════════════════════════════════════════
  var PHOTO_THUMB_SHOW_MS = 2000;
  var PHOTO_THUMB_FADE_MS = 300;
  var photoThumbTimer = null;
  var photoThumbHideTimer = null;
  var photoThumbUrl = null;
  var photoThumbRevoked = 0;   // 테스트용: URL.revokeObjectURL 호출 횟수
  function resetPhotoThumb() {
    if (photoThumbTimer) { clearTimeout(photoThumbTimer); photoThumbTimer = null; }
    if (photoThumbHideTimer) { clearTimeout(photoThumbHideTimer); photoThumbHideTimer = null; }
    if (photoThumbUrl) { try { URL.revokeObjectURL(photoThumbUrl); } catch (e) {} photoThumbUrl = null; photoThumbRevoked++; }
    if (photoThumb) { photoThumb.hidden = true; photoThumb.classList.remove('out'); }
    if (photoThumbImg) { try { photoThumbImg.removeAttribute('src'); } catch (e) {} }
    if (photoThumbLabel) photoThumbLabel.textContent = '';
  }
  function showPhotoThumb(blob, fname) {
    if (!photoThumb || !photoThumbImg || !blob) return;
    if (photoThumbTimer) { clearTimeout(photoThumbTimer); photoThumbTimer = null; }
    if (photoThumbHideTimer) { clearTimeout(photoThumbHideTimer); photoThumbHideTimer = null; }
    if (photoThumbUrl) { try { URL.revokeObjectURL(photoThumbUrl); } catch (e) {} photoThumbUrl = null; photoThumbRevoked++; }
    photoThumbUrl = URL.createObjectURL(blob);
    photoThumbImg.src = photoThumbUrl;
    photoThumbLabel.textContent = String(fname || '').replace(/\.jpg$/i, '');
    photoThumb.classList.remove('out');
    photoThumb.hidden = false;
    photoThumbTimer = setTimeout(function () {
      photoThumbTimer = null;
      // 2.0초 표시 → 부드럽게 사라짐 → 사라진 뒤 object URL 해제 (누수 없음)
      if (photoThumb && !photoThumb.hidden) photoThumb.classList.add('out');
      photoThumbHideTimer = setTimeout(function () {
        photoThumbHideTimer = null;
        if (photoThumb) { photoThumb.hidden = true; photoThumb.classList.remove('out'); }
        if (photoThumbImg) { try { photoThumbImg.removeAttribute('src'); } catch (e) {} }
        if (photoThumbUrl) { try { URL.revokeObjectURL(photoThumbUrl); } catch (e) {} photoThumbUrl = null; photoThumbRevoked++; }
      }, PHOTO_THUMB_FADE_MS);
    }, PHOTO_THUMB_SHOW_MS);
  }
  function getPhotoThumbState() {
    var opacity = null;
    try { opacity = photoThumb ? parseFloat(getComputedStyle(photoThumb).opacity) : null; } catch (e) {}
    var src = photoThumbImg ? (photoThumbImg.getAttribute('src') || '') : '';
    return {
      hidden: photoThumb ? photoThumb.hidden : true,
      out: photoThumb ? photoThumb.classList.contains('out') : false,
      opacity: opacity,
      src: src,
      hasBlobUrl: src.indexOf('blob:') === 0,
      label: photoThumbLabel ? photoThumbLabel.textContent : '',
      imgLoaded: !!(photoThumbImg && photoThumbImg.complete && photoThumbImg.naturalWidth > 0),
      revokedCount: photoThumbRevoked,
      urlAlive: !!photoThumbUrl
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // v21 #5: 도면 번호 옆 사진 부족(<2장) 빨간 점 — 화면 오버레이 전용
  // ══════════════════════════════════════════════════════════════════════════
  var PHOTO_SHORT_MIN = 2;          // 이 장수 미만이면 사진 부족
  var PHOTO_DOT_R_CSS = 4;          // 빨간 점 반지름 (CSS px)
  var PHOTO_DOT_HALO_CSS = 1.5;     // 바깥 흰 테두리 두께 (CSS px)
  var photoDotDraws = 0;            // 테스트용: 실제로 점을 그린 횟수
  function photoCountFor(house) {
    var c = photoCounts[String(house == null ? '' : house)];
    var a = c ? (parseInt(c.A, 10) || 0) : 0;
    var b = c ? (parseInt(c.B, 10) || 0) : 0;
    return { A: a, B: b, total: a + b };
  }
  function numberNeedsPhotoDot(a) {
    if (!a || a.type !== 'number' || !a.text) return false;
    return photoCountFor(a.text).total < PHOTO_SHORT_MIN;
  }
  function photoDotGeom(a) {
    var sc = view.scale || 1;
    var b = getNumberBox(a);
    var r = PHOTO_DOT_R_CSS / sc;
    var halo = PHOTO_DOT_HALO_CSS / sc;
    return { cx: b.x + b.w + r * 1.15 + halo, cy: b.y - r * 0.15, r: r, halo: halo, box: b };
  }
  function drawPhotoShortDot(ctx, a) {
    if (!numberNeedsPhotoDot(a)) return;
    var g = photoDotGeom(a);
    ctx.save();
    // 흰 테두리(바깥 원) → 빨간 점 — 복잡한 CAD 선 위에서도 또렷하게
    ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r + g.halo, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    ctx.beginPath(); ctx.arc(g.cx, g.cy, g.r, 0, Math.PI * 2);
    ctx.fillStyle = '#EF4444'; ctx.fill();
    ctx.restore();
    photoDotDraws++;
  }
  function getPhotoDotInfo() {
    var out = [];
    for (var i = 0; i < annotations.length; i++) {
      var a = annotations[i];
      if (a.type !== 'number') continue;
      if (a.page !== pageNum) continue;
      var c = photoCountFor(a.text);
      var g = photoDotGeom(a);
      var css = pageToCss(g.cx, g.cy);
      out.push({ text: a.text, A: c.A, B: c.B, total: c.total, needs: c.total < PHOTO_SHORT_MIN,
        xCss: css.x, yCss: css.y, rCss: PHOTO_DOT_R_CSS, halo: PHOTO_DOT_HALO_CSS });
    }
    return out;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // v22 #4: 안드로이드 < 뒤로가기 연동 (history 보호 항목 + popstate)
  //  1순위 모달 닫기 → 2순위 작업일보 닫고 PDF로 → 3순위 PDF 기본 화면: 이동/종료 확인
  // ══════════════════════════════════════════════════════════════════════════
  var backExitArmed = false;
  function isBackGuardState() { return !!(window.history.state && window.history.state.pdfmarkGuard); }
  function ensureBackGuard() {
    if (isBackGuardState()) return false;
    try { window.history.pushState({ pdfmarkGuard: true }, ''); return true; } catch (e) { return false; }
  }
  function openBackConfirm() {
    if (!backConfirmModal) return;
    clearPointers();
    markModalOpen(backConfirmModal);
  }
  function closeBackConfirm() {
    if (backConfirmModal && !backConfirmModal.hidden) markModalClosed(backConfirmModal);
  }
  function backModalGoWorklog() {
    closeBackConfirm();
    setWorklogOpen(true);
    ensureBackGuard();
  }
  function backModalCancel() {
    closeBackConfirm();
    ensureBackGuard();
  }
  function backModalExit() {
    closeBackConfirm();
    backExitArmed = true;
    setTimeout(function () { backExitArmed = false; }, 600);
    try { window.history.back(); } catch (e) {}
  }
  function handleBackPopState() {
    if (backExitArmed) { backExitArmed = false; return; }
    if (pinLock && !pinLock.hidden) { ensureBackGuard(); return; }
    // 1순위: 열린 모달을 닫고 앱에 머문다
    if (anyModalOpen()) { closeTopModal(); ensureBackGuard(); return; }
    // 2순위: 작업일보 → PDF 도면으로
    if (worklogOpen) { setWorklogOpen(false); ensureBackGuard(); return; }
    // 3순위: PDF 기본 화면 → 이동/종료 확인
    openBackConfirm();
    ensureBackGuard();
  }
  window.addEventListener('popstate', handleBackPopState);
  // v23 #4: 안드로이드 Chrome History Intervention 은 사용자 제스처 없는 pushState 를 건너뛸 수 있다.
  //  → 실제 사용자 제스처(pointerdown·click, 캡처·passive) 안에서도 보호 항목을 다시 깐다.
  //    이미 보호 상태면 isBackGuardState() 에서 바로 끝나므로 history 항목이 쌓이지 않는다 (한 겹 유지).
  var backGestureAt = 0;
  function backGestureGuard() {
    if (isBackGuardState()) return;
    var now = performance.now();
    if (now - backGestureAt < 120) return;
    backGestureAt = now;
    ensureBackGuard();
  }
  document.addEventListener('pointerdown', backGestureGuard, { capture: true, passive: true });
  document.addEventListener('click', backGestureGuard, { capture: true, passive: true });
  if (backExitBtn) backExitBtn.addEventListener('click', function () { if (!modalClickAllowed(backConfirmModal)) return; backModalExit(); });
  if (backCancelBtn) backCancelBtn.addEventListener('click', function () { if (!modalClickAllowed(backConfirmModal)) return; backModalCancel(); });
  if (backWorklogBtn) backWorklogBtn.addEventListener('click', function () { if (!modalClickAllowed(backConfirmModal)) return; backModalGoWorklog(); });
  if (backConfirmModal) backConfirmModal.addEventListener('click', function (e) { if (e.target === backConfirmModal && modalClickAllowed(backConfirmModal)) backModalCancel(); });

  // ── 초기화 ─────────────────────────────────────────────────────────────
  document.documentElement.dataset.theme = 'light';
  initPinLock();
  ensureBackGuard();   // v22: 안드로이드 뒤로가기 보호 항목 (한 겹)
  loadNumberCfg();
  loadPhotoCounts();   // v21: 사진 부족 빨간 점·CSV 사진번호를 위해 시작 시 한 번 읽는다
  loadWorklog();
  loadDoneHighlight(); // v27: 조사완료 빨간 원 상태 복원
  buildTray();
  buildTextPresets();
  if (window.PDFMarkDXF) window.PDFMarkDXF.init({
    requestDraw: function () { draw(); },
    getView: function () { return view; },
    setRotation: function (r) { view.rot = r || 0; clampView(); draw(); saveViewSoon(); },
    toast: function (m) { toast(m); },
    getCssSize: function () { return cssSize(); }
  });
  stage.dataset.tool = 'numbering';
  toolbar.classList.add('disabled');
  updatePenMenu();
  updateVertexBar();
  draw();
  updateFindBtn();
  restoreLastPdf();

  // 서비스 워커 (오프라인)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function (e) { console.warn('SW 등록 실패', e); });
    });
  }

  // (테스트/디버그용) 내부 상태 읽기 전용 노출
  window.__pdfmark = {
    getAnnotations: function () { return JSON.parse(JSON.stringify(annotations)); },
    getView: function () { return { pageW: pageW, pageH: pageH, pageNum: pageNum, scale: view.scale, tx: view.tx, ty: view.ty, rot: view.rot || 0 }; },
    getDocMode: function () { return docMode; },
    _searchTargetScale: function () { return searchTargetScale(); },
    getDxfState: function () { return (window.PDFMarkDXF && window.PDFMarkDXF.getState) ? window.PDFMarkDXF.getState() : null; },
    getDxfDraw: function () { return lastDxfDraw ? JSON.parse(JSON.stringify(lastDxfDraw)) : null; },
    getCurrentSizes: function () { return { symbol: curSymbolSize(), number: curNumberSize(), text: curTextSize(), lineWidth: linePtWidth('link'), newWidth: linePtWidth('new-poly') }; },
    getTool: function () { return tool; },
    getDraft: function () { return draftPoly ? JSON.parse(JSON.stringify(draftPoly)) : null; },
    getState: function () {
      return {
        tool: tool, penMode: penMode, symbol: Symbols.SYMBOLS[currentSymbol].id,
        numbering: { base: numbering.base, next: computeNextNumber(), lastPlaced: numbering.lastPlaced, nextText: computeNextNumber() != null ? formatNumber(computeNextNumber()) : null },
        numCfg: { enabled: !!numberCfg.enabled, prefix: numberCfg.prefix, padDigits: numberCfg.padDigits },
        worklogOpen: worklogOpen, worklogBtnLabel: worklogBtnLabel ? worklogBtnLabel.textContent : '',
        dupModalHidden: dupSymbolModal.hidden, lastStampedSymbolId: lastStampedSymbolId, pendingDup: !!pendingDup,
        rotating: !!(rotating && findAnnByUid(rotating.uid)),
        vertexEdit: vertexEdit ? { uid: vertexEdit.uid, dragIdx: vertexEdit.dragIdx } : null,
        baseReady: !!baseLayer, detailCount: (sharpFrame && sharpFrame.ready) ? 1 : 0, sharp: isViewportSharp(), rendering: !!detailTask, drawSource: lastDrawSource,
        mipLevel: lastMipLevel, mipWidths: (baseLayer && baseLayer.levels) ? baseLayer.levels.map(function (l) { return l.canvas.width; }) : [],
        baseWidth: baseLayer ? baseLayer.canvas.width : 0, baseHeight: baseLayer ? baseLayer.canvas.height : 0,
        baseMaxSide: BASE_MAX_SIDE, lineWidth: LINE_WIDTH, estWidth: EST_WIDTH, sharpDprCap: SHARP_DPR_CAP, overscan: OVERSCAN,
        pdfName: pdfName, pdfSize: pdfSize, pageCount: numPages,
        busy: busyCount, penMenuHidden: penMenu.hidden, trayHidden: symbolTray.hidden,
        textModalHidden: textModal.hidden, numberModalHidden: numberModal.hidden, saveModalHidden: saveModal.hidden,
        vectorReady: vectorReady(), vectorStatus: vecInfo.status, vectorReason: vecInfo.reason || '',
        vectorBuildMs: vecInfo.buildMs, vectorWallMs: vecInfo.wallMs, vectorItems: vecInfo.items, vectorTexts: vecInfo.texts,
        vectorLastMs: vecInfo.lastMs, vectorLastItems: vecInfo.lastItems, vectorDraws: vecInfo.draws,
        sheetBoxes: sheetBoxes.length, sheetScanDone: sheetScanDone,
        pointers: pointers.size, longPressMs: LONG_PRESS_MS, longPressTol: LONG_PRESS_MOVE_TOL,
        dragHoldMs: DRAG_HOLD_MS, dragHoldTol: DRAG_HOLD_TOL, dragArmed: !!(single && single.mode === 'drag' && single.armed),
        singleMode: single ? single.mode : '', rowDeleteHoldMs: ROW_DELETE_HOLD_MS,
        autoFill: autoFillOn(), autoFillMode: autoFillMode,
        wlDelRowModalHidden: wlDelRowModal ? wlDelRowModal.hidden : true,
        photoModalHidden: photoModal ? photoModal.hidden : true
      };
    },
    getPerf: function () {
      return {
        detailRenders: perf.detailRenders, detailMs: perf.detailMs.slice(),
        baseMs: perf.baseMs, cancelled: perf.cancelled,
        cache: (sharpFrame && sharpFrame.ready) ? [{ view: sharpFrame.view, padX: sharpFrame.padX, padY: sharpFrame.padY, ms: sharpFrame.ms, page: sharpFrame.page, w: sharpFrame.canvas.width, h: sharpFrame.canvas.height, wCss: sharpFrame.wCss, hCss: sharpFrame.hCss, dpr: sharpFrame.dpr }] : []
      };
    },
    getMipInfo: function () {
      if (!baseLayer || !baseLayer.levels) return null;
      return {
        maxSide: BASE_MAX_SIDE, chosen: lastMipLevel,
        levels: baseLayer.levels.map(function (l) { return { w: l.canvas.width, h: l.canvas.height, scale: l.scale }; }),
        baseScale: baseLayer.scale, viewScale: view.scale, dpr: dpr()
      };
    },
    getDetailRects: function () {
      var f = sharpFrame;
      if (!f || !f.ready || f.page !== pageNum) return [];
      var r = frameScreenRect(f);
      var s = cssSize(), W = s.w, H = s.h, d = dpr();
      return [{
        x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, view: f.view, w: f.canvas.width, h: f.canvas.height,
        covers: frameCoversViewport(f, 0, 0), scaleMatch: frameScaleMatches(f),
        drawn: !!(frameCoversViewport(f, 0, 0) && (!baseCoversViewport() || frameScaleMatches(f))),
        exact: Math.abs(r.kx - 1) < 1e-3 && Math.abs(r.ky - 1) < 1e-3,
        rectCss: { left: r.x0 / d, top: r.y0 / d, right: r.x1 / d, bottom: r.y1 / d }, screenCss: { w: W, h: H }
      }];
    },
    getFrameInfo: function () {
      var f = sharpFrame;
      if (!f || !f.ready) return null;
      var r = frameScreenRect(f), s = cssSize(), d = dpr();
      return {
        view: f.view, padX: f.padX, padY: f.padY, w: f.canvas.width, h: f.canvas.height, dpr: f.dpr,
        covers: frameCoversViewport(f, 0, 0), coversMargin: frameCoversViewport(f, FRAME_ACCEPT_MARGIN, FRAME_ACCEPT_MARGIN),
        scaleMatch: frameScaleMatches(f), rendering: !!detailTask,
        rectCss: { left: r.x0 / d, top: r.y0 / d, right: r.x1 / d, bottom: r.y1 / d }, screenCss: { w: s.w, h: s.h },
        baseCovers: baseCoversViewport()
      };
    },
    getStyles: function () {
      var lines = {};
      Object.keys(LINE_STYLES).forEach(function (k) { lines[k] = { color: LINE_STYLES[k].color, aci: LINE_STYLES[k].aci, width: linePtWidth(k), layer: LINE_STYLES[k].layer }; });
      return {
        symbolColor: SYMBOL_COLOR, symbolACIs: Symbols.SYMBOLS.map(function (s) { return s.aci; }),
        number: { color: NUMBER_STYLE.color, size: NUMBER_STYLE.size, aci: NUMBER_STYLE.aci },
        text: { color: TEXT_STYLE.color, size: TEXT_STYLE.size, aci: TEXT_STYLE.aci },
        lines: lines, lineWidth: LINE_WIDTH, estWidth: EST_WIDTH, ink: Symbols.INK
      };
    },
    getVectorInfo: function () {
      return {
        status: vecInfo.status, reason: vecInfo.reason || '', buildMs: vecInfo.buildMs, wallMs: vecInfo.wallMs,
        page: vecInfo.page, items: vecInfo.items, texts: vecInfo.texts,
        lastMs: vecInfo.lastMs, lastItems: vecInfo.lastItems, lastTexts: vecInfo.lastTexts, draws: vecInfo.draws,
        recent: vecInfo.recent.slice(),
        stats: vecPage ? vecPage.stats : null, clip: vecPage ? vecPage.clip : null
      };
    },
    clearPointers: clearPointers,
    getVertexEdit: function () {
      if (!vertexEdit) return null;
      var a = findAnnByUid(vertexEdit.uid);
      return { uid: vertexEdit.uid, dragIdx: vertexEdit.dragIdx, pts: a ? JSON.parse(JSON.stringify(a.pts)) : null };
    },
    trimToBlue: trimToBlue,
    textBox: function (a) { return getCenteredBox(a); },
    computeNextNumber: computeNextNumber,
    formatNumber: function (n) { return formatNumber(n); },
    numberPreviewText: function (cfg, n) { return numberPreviewText(cfg || numberCfg, n || 1); },
    getNumberCfg: function () { return { enabled: !!numberCfg.enabled, prefix: numberCfg.prefix, padDigits: numberCfg.padDigits }; },
    getWorklog: function () { return wl ? JSON.parse(JSON.stringify(wl)) : null; },
    getTheme: function () { return 'light'; },
    getPhotoState: function () {
      var tracks = [];
      try { if (photoStream && photoStream.getTracks) tracks = photoStream.getTracks().map(function (t) { return { kind: t.kind, readyState: t.readyState }; }); } catch (e) {}
      var lim = photoZoomLimits();
      return {
        active: !!photoStream, tracks: tracks,
        videoW: photoVideo ? photoVideo.videoWidth : 0, videoH: photoVideo ? photoVideo.videoHeight : 0,
        readyState: photoVideo ? photoVideo.readyState : 0, paused: photoVideo ? photoVideo.paused : true,
        hasSrc: !!(photoVideo && photoVideo.srcObject),
        msg: photoCamMsg ? photoCamMsg.textContent : '', msgHidden: photoCamMsg ? photoCamMsg.hidden : true,
        zoom: photoZoom, zoomText: photoZoomBadge ? photoZoomBadge.textContent : '',
        zoomMode: photoZoomMode, zoomMin: lim.min, zoomMax: lim.max,
        videoTransform: photoVideo ? (photoVideo.style.transform || '') : '',
        lensCount: photoLensList.length,
        lensVisible: photoLensToggle ? !photoLensToggle.hidden : false,
        lensActive: photoLensActive,
        zoomPreset: photoActivePreset(),
        pendingZoom: photoPendingZoom,
        presetButtons: photoLensToggle ? Array.prototype.map.call(photoLensToggle.querySelectorAll('button'), function (b) {
          return { id: b.id, text: b.textContent.trim(), zoom: b.getAttribute('data-zoom'), on: b.classList.contains('on'), hidden: !!b.hidden };
        }) : [],
        lensWide: photoLensWide ? { deviceId: photoLensWide.deviceId, label: photoLensWide.label } : null,
        lensMain: photoLensMain ? { deviceId: photoLensMain.deviceId, label: photoLensMain.label } : null,
        hwZoom: photoZoomHw ? { min: photoZoomHw.min, max: photoZoomHw.max, step: photoZoomHw.step } : null,
        flashOn: photoFlash ? photoFlash.classList.contains('on') : false,
        flashOpacity: photoFlash ? (function () { try { return parseFloat(getComputedStyle(photoFlash).opacity); } catch (e) { return null; } })() : null,
        closePending: photoCloseAfterShot
      };
    },
    getLastPhoto: function () { return photoLastCapture ? JSON.parse(JSON.stringify(photoLastCapture)) : null; },
    photoCropBox: function (srcW, srcH, zoom, videoW, videoH) {
      var fs = (videoW && videoH) ? photoPreviewMatchScale(srcW, srcH, videoW, videoH) : 1;
      var c = computePhotoCrop(srcW, srcH, zoom, fs);
      var o = photoOutputSize(c.sw);
      return { sx: c.sx, sy: c.sy, sw: c.sw, sh: c.sh, outW: o.w, outH: o.h, ratio: o.w / o.h, fovScale: fs };
    },
    photoPreviewMatchScale: photoPreviewMatchScale,
    getSheetBoxes: function () { return JSON.parse(JSON.stringify(sheetBoxes)); },
    getWlCopy: function () { return wlCopy ? { ci: wlCopy.ci, key: wlCopy.key, val: wlCopy.val } : null; },
    // v21 테스트/디버그용 읽기 전용 상태
    getSearchState: function () {
      var pulse = null;
      if (searchPulse) {
        var pa = searchPulse.uid ? findAnnByUid(searchPulse.uid) : null;
        var pxx = pa ? pa.x : searchPulse.x, pyy = pa ? pa.y : searchPulse.y;
        var pbox = pa ? getNumberBox(pa) : { x: pxx - 2, y: pyy - 1, w: 4, h: 2 };
        var pcss = pageToCss(pxx, pyy);
        pulse = { active: true, text: searchPulse.text, uid: searchPulse.uid, page: searchPulse.page,
          xCss: pcss.x, yCss: pcss.y, remainingMs: Math.max(0, searchPulse.until - performance.now()),
          baseRadiusCss: Math.max(pbox.w, pbox.h) * 0.9 * view.scale + 7 };
      }
      return {
        modalOpen: searchModal ? !searchModal.hidden : false,
        inputValue: searchInput ? searchInput.value : '',
        matches: searchMatches.map(function (a) { return { text: a.text, uid: a.uid, sheetLabel: a.sheetLabel || '', chip: searchChipLabel(a), num: a.num }; }),
        selectedUid: searchSelUid,
        selectedText: (function () { var a = searchSelectedAnn(); return a ? a.text : null; })(),
        goDisabled: searchGo ? !!searchGo.disabled : null,
        hint: searchHint ? searchHint.textContent : '',
        pulse: pulse,
        pulseDraws: searchPulseDraws,
        animating: !!searchJumpAnim,
        lastJump: searchLastJump ? JSON.parse(JSON.stringify(searchLastJump)) : null,
        findBtnHidden: findBtn ? !!findBtn.hidden : null
      };
    },
    getPhotoWarnState: function () {
      return {
        open: photoWarnModal ? !photoWarnModal.hidden : false,
        msg: photoWarnMsg ? photoWarnMsg.textContent : '',
        pending: pendingNumberPlace ? JSON.parse(JSON.stringify(pendingNumberPlace)) : null,
        buttons: [photoWarnCancel, photoWarnShoot, photoWarnGo].map(function (b) { return b ? b.textContent.trim() : null; })
      };
    },
    getPhotoThumbState: getPhotoThumbState,
    getPhotoDotInfo: getPhotoDotInfo,
    getPhotoDotDraws: function () { return photoDotDraws; },
    getPhotoCounts: function () { return JSON.parse(JSON.stringify(photoCounts)); },
    photoFileNameList: photoFileNameList,
    loadPhotoCounts: loadPhotoCounts,
    jumpToNumber: jumpToNumber,
    // v22 테스트/디버그용 읽기 전용 상태
    getTrayState: function () {
      var slots = trayItems ? Array.prototype.map.call(trayItems.children, function (el, i) {
        var idx = parseInt(el.dataset.idx, 10);
        var sym = Symbols.SYMBOLS[idx];
        var r = el.getBoundingClientRect();
        var tn = el.querySelector('.tnum');
        return { slot: i, idx: idx, id: sym.id, name: sym.name, num: sym.num,
          tnum: tn ? tn.textContent : '', label: '', hasLabel: false,
          aria: el.getAttribute('aria-label'),
          hasMore: !!el.querySelector('.tray-more'), on: el.classList.contains('on'),
          left: r.left, top: r.top, w: r.width, h: r.height };
      }) : [];
      var popRect = null;
      if (trayPopup && !trayPopup.hidden) {
        var pr = trayPopup.getBoundingClientRect();
        popRect = { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom, w: pr.width, h: pr.height };
      }
      var tr = symbolTray ? symbolTray.getBoundingClientRect() : null;
      return {
        slots: slots,
        popupOpen: trayPopup ? !trayPopup.hidden : false,
        popupButtons: trayPopupItems ? Array.prototype.map.call(trayPopupItems.children, function (b) {
          var idx = parseInt(b.dataset.idx, 10);
          var r = b.getBoundingClientRect();
          var ptn = b.querySelector('.tnum');
          return { idx: idx, id: Symbols.SYMBOLS[idx].id, name: Symbols.SYMBOLS[idx].name, num: Symbols.SYMBOLS[idx].num,
            tnum: ptn ? ptn.textContent : '',
            label: b.querySelector('.tray-pop-label') ? b.querySelector('.tray-pop-label').textContent : b.textContent.trim(),
            on: b.classList.contains('on'), left: r.left, top: r.top, w: r.width, h: r.height };
        }) : [],
        popupRect: popRect,
        trayRect: tr ? { left: tr.left, top: tr.top, right: tr.right, bottom: tr.bottom, w: tr.width, h: tr.height } : null,
        symbol: Symbols.SYMBOLS[currentSymbol].id,
        currentSymbol: currentSymbol
      };
    },
    getTextState: function () {
      var r = (textModal && !textModal.hidden) ? textModal.querySelector('.modal-card').getBoundingClientRect() : null;
      return {
        tool: tool,
        modalOpen: textModal ? !textModal.hidden : false,
        title: textModal ? (textModal.querySelector('h3') ? textModal.querySelector('h3').textContent.trim() : '') : '',
        inputValue: textInput ? textInput.value : '',
        bgChecked: textBg ? !!textBg.checked : false,
        surveyDoneChecked: textSurveyDone ? !!textSurveyDone.checked : false,
        surveyHintHidden: textSurveyHint ? !!textSurveyHint.hidden : true,
        selectedPresets: surveyChipButtons().filter(function (b) { return b.classList.contains('on'); }).map(function (b) { return b.dataset.preset; }),
        presetChips: surveyChipButtons().map(function (b) {
          var br = b.getBoundingClientRect();
          return { label: b.dataset.preset, on: b.classList.contains('on'), left: br.left, top: br.top, w: br.width, h: br.height, bottom: br.bottom };
        }),
        pending: pendingText ? JSON.parse(JSON.stringify(pendingText)) : null,
        pendingChoice: pendingTextChoice ? JSON.parse(JSON.stringify(pendingTextChoice)) : null,
        badgeHidden: textBadge ? !!textBadge.hidden : true,
        badgeText: textBadge ? textBadge.textContent : '',
        badgeTitle: textBadge ? (textBadge.title || '') : '',
        modalRect: r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null,
        buttons: [textCancel, textOk].map(function (b) { return b ? b.textContent.trim() : null; })
      };
    },
    // v27: 조사완료 빨간 원 오버레이 상태 (테스트/디버그용)
    getSurveyDoneState: surveyDoneOverlayInfo,
    jumpHighlightRadius: function (text) {
      var a = findNumberAnnByText(text);
      return a ? jumpHighlightRadius(getNumberBox(a), view.scale || 1) : null;
    },
    getHelpState: function () {
      var card = wlHelpModal ? wlHelpModal.querySelector('.modal-card') : null;
      var cr = card ? card.getBoundingClientRect() : null;
      var br = wlHelpBody ? wlHelpBody.getBoundingClientRect() : null;
      var secs = wlHelpBody ? Array.prototype.map.call(wlHelpBody.querySelectorAll('.wl-help-sec'), function (s) {
        return { title: s.querySelector('h4') ? s.querySelector('h4').textContent.trim() : '', text: s.textContent.trim() };
      }) : [];
      var closeR = wlHelpClose ? wlHelpClose.getBoundingClientRect() : null;
      return {
        open: wlHelpModal ? !wlHelpModal.hidden : false,
        title: wlHelpModal && wlHelpModal.querySelector('h3') ? wlHelpModal.querySelector('h3').textContent.trim() : '',
        closeText: wlHelpClose ? wlHelpClose.textContent.trim() : '',
        scrollTop: wlHelpBody ? wlHelpBody.scrollTop : null,
        scrollHeight: wlHelpBody ? wlHelpBody.scrollHeight : null,
        clientHeight: wlHelpBody ? wlHelpBody.clientHeight : null,
        scrollable: !!(wlHelpBody && wlHelpBody.scrollHeight > wlHelpBody.clientHeight + 1),
        card: cr ? { left: cr.left, top: cr.top, right: cr.right, bottom: cr.bottom, w: cr.width, h: cr.height } : null,
        body: br ? { left: br.left, top: br.top, right: br.right, bottom: br.bottom, w: br.width, h: br.height } : null,
        sectionCount: secs.length,
        sections: secs,
        text: wlHelpBody ? wlHelpBody.textContent : '',
        hasMarkdownStars: wlHelpBody ? /\*\*/.test(wlHelpBody.textContent) : false,
        closeInView: !!(closeR && closeR.top >= 0 && closeR.bottom <= window.innerHeight + 1 && closeR.width > 40 && closeR.height >= 36),
        anyModal: anyModalOpen()
      };
    },
    getAddrIndex: function () {
      var e = addrIndexByPage[pageNum];
      return { status: e ? e.status : 'none', radiusMm: wlAddrRadiusMm(), radiusPt: wlAddrRadiusPt(),
        addresses: e ? JSON.parse(JSON.stringify(e.addresses.map(function (a) {
          return { text: a.text, raw: a.raw, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1, page: a.page };
        }))) : [] };
    },
    findRoadAddressAt: function (x, y) { var h = roadAddrAtPoint({ x: x, y: y }); return h ? JSON.parse(JSON.stringify(h)) : null; },
    getWlModalState: function () {
      var qbtns = wlModal ? Array.prototype.map.call(wlModal.querySelectorAll('.wl-septic-qty-btns .wl-qty-btn'), function (b) {
        return { text: b.textContent.trim(), count: b.dataset.count || '', on: b.classList.contains('on') };
      }) : [];
      var opts = wlModal ? Array.prototype.map.call(wlModal.querySelectorAll('.wl-opt-grid .wl-opt'), function (b) {
        return { text: b.textContent.trim(), on: b.classList.contains('on') };
      }) : [];
      var field = wlModal ? wlModal.querySelector('.wl-septic-field') : null;
      var inp = wlModal ? wlModal.querySelector('.wl-septic-input') : null;
      return { open: wlModal ? !wlModal.hidden : false, title: wlModalTitle ? wlModalTitle.textContent : '',
        septicButtons: qbtns, optionButtons: opts, fieldHidden: field ? field.hidden : null,
        inputValue: inp ? inp.value : '', activeIsInput: !!(inp && document.activeElement === inp),
        buttons: [wlModalClear, wlModalCancel, wlModalOk].map(function (b) { return b ? b.textContent.trim() : null; }) };
    },
    getWlDelColState: function () {
      return {
        open: wlDelColModal ? !wlDelColModal.hidden : false,
        title: wlDelColModal ? (wlDelColModal.querySelector('h3') ? wlDelColModal.querySelector('h3').textContent.trim() : '') : '',
        msg: wlDelColName ? wlDelColName.textContent : '',
        pendingCi: wlPendingDelCi,
        buttons: [wlDelColCancel, wlDelColOk].map(function (b) { return b ? b.textContent.trim() : null; }),
        okClass: wlDelColOk ? wlDelColOk.className : ''
      };
    },
    getBackState: function () {
      var r = (backConfirmModal && !backConfirmModal.hidden) ? backConfirmModal.querySelector('.modal-card').getBoundingClientRect() : null;
      return {
        guard: isBackGuardState(),
        modalOpen: backConfirmModal ? !backConfirmModal.hidden : false,
        title: (backConfirmModal && !backConfirmModal.hidden) ? backConfirmModal.querySelector('h3').textContent.trim() : '',
        msg: backConfirmMsg ? backConfirmMsg.textContent.trim() : '',
        buttons: [backExitBtn, backCancelBtn, backWorklogBtn].map(function (b) { return b ? b.textContent.trim() : null; }),
        exitArmed: backExitArmed,
        historyLength: window.history.length,
        worklogOpen: worklogOpen,
        anyModal: anyModalOpen(),
        modalRect: r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
      };
    },
    getWlScroll: function () { return wlScroll ? { left: wlScroll.scrollLeft, max: wlScroll.scrollWidth - wlScroll.clientWidth } : null; },
    buildWorklogCsv: buildWorklogCsv,
    buildBackupData: buildBackupData,
    exportFileNames: exportFileNames,
    getDriveBackupUrl: getDriveBackupUrl,
    getWorkerName: getWorkerName,
    setWorkerName: setWorkerName,
    getPendingDrivePayload: function () { return pendingDrivePayload ? JSON.parse(JSON.stringify(pendingDrivePayload)) : null; },
    getPhotoHouseState: function () {
      return {
        value: photoHouseInput ? photoHouseInput.value : '',
        prevText: photoPrevBtn ? photoPrevBtn.textContent.trim() : null,
        nextText: photoNextBtn ? photoNextBtn.textContent.trim() : null,
        aCount: photoACount ? photoACount.textContent : '',
        bCount: photoBCount ? photoBCount.textContent : '',
        modalOpen: photoModal ? !photoModal.hidden : false
      };
    },
    setWorklogOpen: setWorklogOpen,
    addWorklogCol: addWorklogCol,
    sha256HexSync: sha256HexSync,
    _idb: { get: idbGetLastPdf },
    isSharp: isViewportSharp,
    isBaseCovered: baseCoversViewport,
    effectivePts: function (a) { return effectivePts(a); },
    trimPolylinePts: trimPolylinePts,
    rayExit: Symbols.rayExit,
    buildDXF: buildDXF,
    exportPdf: exportPdf,
    exportDxf: exportDxf,
    forceSharpen: sharpenNow,
    toPage: toPage,
    _snap: function () { return isViewportSharp() ? { scale: view.scale, tx: view.tx, ty: view.ty } : null; },
    setTool: setTool
  };
})();
