# MouseLift 하드웨어 확인 및 코드 수정 체크리스트

업데이트: 2026-10-26

## 현재 확인된 내용

- 제공 사진 image(8).png의 `seeed studio`, `Model: XIAO-ESP32-S3` 표기로 **Seeed Studio XIAO ESP32S3** 보드를 확인했다. 보드 리비전 및 Sense 확장 보드 포함 여부는 미확인. 사진에는 카메라 확장 보드가 보이지 않는다.
- 공식 문서 기준: 21 × 17.8mm, ESP32-S3R8, BLE 5.0, USB-C, 리튬 배터리 충전 관리 지원. 사진에서 배터리와 외장 안테나는 확인되지 않는다. USB-C만 연결한다고 무선 독립 구동이 되는 것은 아니다.
- 기본 I²C 핀은 **D4 = GPIO5 = SDA**, **D5 = GPIO6 = SCL**이다. 무선 통신에는 BLE 경로를 준비하며, Bluetooth Classic/SPP 코드로 대체하지 않는다.
- 센서로 논의한 판매 제품: VL6180X / TOF050C 표기 모듈. 구매 및 현물 수령 여부, 실제 핀 배열과 프로토콜은 별도 확인한다.
- 현재 PC 구현은 USB 시리얼 및 BLE 검색·notify 수신·재연결을 지원한다. 실제 RF 링크·Windows 현물 검증은 미실시.
- XIAO ESP32S3 + VL6180X용 Arduino 펌웨어를 추가했다. 기존 Pico + VL53L4CD CircuitPython 예제는 별도 유지하며 서로 바꿔 업로드하지 않는다.

## 다음 작업

- [x] 보드 앞면 사진의 제품명으로 XIAO ESP32S3를 식별하고 공식 기본 I²C 핀맵을 확인했다. 현물 통신 검증은 별도다.
- [ ] 뒷면 및 보드 리비전, Sense 확장 유무, 헤더 접합 상태, 외장 안테나 확보 여부를 확인한다.
- [x] 공식 문서에서 USB-C 전원·데이터 및 배터리 충전 관리 지원을 확인했다. 현물 충전 시험은 미실시.
- [ ] 배터리 유무, 단자·극성·허용 규격을 확인하고 독립 구동·충전을 검증한다. 외장 안테나를 확보해 BLE 수신 상태를 점검한다.
- [ ] USB 유선 시연과 블루투스 무선 운용 중 실제 사용할 경로를 결정한다. 블루투스 지원 보드라도 USB 시리얼 경로를 먼저 검증할 수 있다.
- [ ] 보드의 GPIO 전압, 센서 전원 입력, SDA/SCL 풀업 전압 및 레벨변환 유무를 확인하고 I²C 배선을 확정한다. Uno용 핀 번호와 5V 신호를 그대로 적용하지 않는다.
- [ ] 센서 현물의 모델·핀 표기·통신 규격을 확인한다. VL6180X 직접 제어형인지 별도 컨트롤러가 붙은 모듈인지 구분하고 해당 드라이버·초기화·출력 단위를 확인한다.
- [x] XIAO ESP32S3용 Arduino 펌웨어 작성 및 Arduino-ESP32 3.3.6 + Pololu VL6180X 1.4.0 조합 컴파일 완료. D4/GPIO5 및 D5/GPIO6 I²C, mm 출력, 상태 검사, 측정 시간 제한 적용. 현물 업로드는 별도다.
- [ ] USB 시리얼 운용 시 기존 `DIST_MM,<거리>\n` 형식과 기본 115200 baud를 유지하고 실제 COM 포트 인식·전송률을 확인한다. 같은 형식을 유지하면 PC 수신부의 변경을 최소화할 수 있다.
- [x] BLE 거리 GATT 서비스·notify와 PC 수신 어댑터·검색/연결 UI를 구현했다. Bluetooth Classic/SPP 대신 BLE를 사용한다.
- [ ] 무선 연결의 끊김·재연결·중복/지연 표본 처리를 확인하고 기존 stale 감지 및 무효 상태에서 1× 복귀 동작을 검증한다.
- [ ] 실제 책상과 장착 위치에서 기본 거리·노이즈·측정률·센서→화면 지연을 측정한 뒤 영점·필터·이진 임계값·연속 gain 범위를 조정한다. 마우스 기울기 영향도 확인한다.

## 참고할 공식 자료

- 확인된 모델 XIAO ESP32S3: https://wiki.seeedstudio.com/xiao_esp32s3_getting_started/
- XIAO ESP32S3 핀 다중화: https://wiki.seeedstudio.com/xiao_esp32s3_pin_multiplexing/

초기 식별 후보 참고:

- ESP32-C3 SuperMini: https://circuitpython.org/board/makergo_esp32c3_supermini/
- XIAO ESP32C3: https://wiki.seeedstudio.com/XIAO_ESP32C3_Getting_Started/
- XIAO nRF52840: https://wiki.seeedstudio.com/XIAO_BLE/
- Arduino Nano ESP32: https://docs.arduino.cc/hardware/nano-esp32/

펌웨어·PC 수신·사용법 구현을 완료했다. 현물 업로드, 센서 값, RF 성능 및 Windows 연결은 미검증이다. 상세 절차: [XIAO 사용법](XIAO_ESP32S3_QUICKSTART.md).
