"""Rebuild original experiment documents. Authoring only: reportlab required."""
from pathlib import Path
import json, random, textwrap
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'static'/'content'
TOPICS=[
('연결 재시도 종료 조건','retry_limit','재시도 횟수가 상한에 도달하면 마지막 오류를 반환한다. 대기 시간은 점진적으로 늘리지만 전체 제한시간을 넘겨서는 안 된다.','Retry requests only while both the attempt budget and the overall deadline remain available.'),
('캐시 만료 기준','cache_expiry','캐시 생성 시각과 마지막 접근 시각은 분리한다. 읽기 요청으로 생성 시각을 갱신하면 오래된 값이 무한히 남을 수 있다.','Cache age is measured from creation, not from the most recent read operation.'),
('중복 이벤트 제거','event_dedup','각 입력에는 시행 식별자와 증가하는 번호를 부여한다. 재전송된 입력은 수신 확인을 돌려주되 결과에는 다시 더하지 않는다.','A repeated event identifier receives an acknowledgement without adding a second observation.'),
('최종 데이터 분할 기준','data_split','같은 참가자의 기록이 학습용과 검증용에 동시에 들어가지 않게 한다. 장치나 문서 조건에 따른 차이도 분할 뒤 확인한다.','Keep all records from one participant in the same partition before comparing document conditions.'),
('센서 영점 보정','sensor_zero','책상 위에서 안정된 거리 표본을 모아 중앙값을 영점으로 사용한다. 보정 중 변화가 크면 기존 값을 덮어쓰지 않는다.','Estimate the resting distance from stable samples and reject a calibration interval with excessive variation.'),
('오류 상태 복구 순서','error_recovery','진행 중인 작업부터 정지하고 미저장 기록을 확인한다. 연결이 돌아와도 중단된 시행을 이어 붙이지 않고 새 시도로 시작한다.','Stop the active attempt, retain pending records, and begin a new attempt after the connection recovers.'),
('휠 입력 단위 변환','wheel_units','브라우저가 전달하는 픽셀·줄·페이지 단위를 먼저 확인한다. 기준 이동량으로 바꾼 후 배율을 한 번만 곱한다.','Normalize pixel, line and page deltas before applying exactly one gain multiplier.'),
('개인정보 제외 항목','privacy_fields','이름과 연락처는 수집하지 않는다. 참가자 식별에는 익명 코드를 사용하며 연구 메모에도 개인을 추정할 표현을 남기지 않는다.','Use anonymous participant codes and omit names, contact details and identifying notes.'),
('결측값 처리 규칙','missing_values','수신되지 않은 거리를 0으로 바꾸면 정상 접촉으로 오인할 수 있다. 결측 상태를 별도로 유지하고 배율은 기본값으로 복귀시킨다.','Preserve missing distance as a missing state rather than replacing it with a valid zero measurement.'),
('목표 노출 시간 정의','target_visibility','목표가 화면과 처음 겹친 시각을 기록한다. 한 번에 화면을 건너뛴 경우에는 실제로 읽을 시간이 있었다고 처리하지 않는다.','Record first visible overlap separately from an input that jumps entirely across the target interval.'),
('방향 반전 집계','direction_changes','이동량이 0인 입력은 방향 판정에서 제외한다. 휠 입력의 반전과 실제 문서 이동 방향의 반전은 각각 기록한다.','Ignore zero deltas and distinguish changes of wheel direction from changes of actual document movement.'),
('버튼 해제 처리','button_release','오른쪽 버튼을 놓으면 즉시 기본 배율로 돌아간다. 창 포커스를 잃거나 입력이 취소되어도 누른 상태가 남지 않게 한다.','Release the gain clutch on button-up, pointer cancellation or loss of window focus.'),
('스크롤바 끝점 대응','scrollbar_edges','최소 손잡이 크기를 적용한 뒤 남은 트랙 길이를 다시 계산한다. 손잡이 양 끝이 문서의 처음과 끝에 정확히 대응해야 한다.','Map the usable track after enforcing the minimum thumb size so both document endpoints remain reachable.'),
('카운트다운 시작 기준','countdown','문서 로딩과 화면 크기 계산을 먼저 마친다. 준비 버튼을 누른 뒤 가림막 위에서 카운트다운하고 공개 프레임에 측정을 시작한다.','Prepare layout before countdown and start the timer on the frame that reveals the document.'),
('기록 저장 확인','save_ack','완료 화면은 서버가 저장을 확인한 뒤 다음 과제를 허용한다. 저장 중 연결이 끊기면 전송 대기 목록을 유지하고 재시도한다.','Wait for durable server acknowledgement before advancing and retain the outbox when transmission fails.'),
('실험 중단 사유','interrupt_reason','전체화면 이탈과 탭 전환, 화면 크기 변경을 서로 다른 사유로 남긴다. 중단된 기록은 성공 결과와 섞지 않는다.','Record fullscreen exit, tab hiding and viewport resize as separate interruption reasons.'),
('필터 지연 확인','filter_latency','센서 값에 여러 평활화를 겹치면 손을 내려놓아도 고속 모드가 늦게 해제될 수 있다. 잡음과 반응 지연을 함께 확인한다.','Evaluate noise reduction together with response delay rather than stacking multiple smoothing filters.'),
('고속 배율 상한','gain_ceiling','최대 배율은 비교 조건 사이에서 동일하게 유지한다. 특정 조건만 빠르게 설정하면 입력 방식 자체의 효과를 구분하기 어렵다.','Use a common maximum gain so a difference of input mechanism is not confused with a difference of speed.'),
('시행 순서 배정','condition_order','세 조건의 여섯 순열을 참가자 코드에 따라 순환 배정한다. 남는 참가자 때문에 순서가 불균형하면 배정 결과를 보고한다.','Cycle through all six condition permutations and report residual imbalance in incomplete groups.'),
('문서 변형 배정','document_variants','같은 목표 위치를 외우는 영향을 줄이기 위해 세 문서 변형을 사용한다. 조건과 변형의 대응은 참가자 사이에서 회전시킨다.','Rotate three document variants across conditions to reduce repeated-location learning.'),
('연습 시행 제외','practice_trials','각 조건의 조작을 익히는 연습은 본 시행과 구분한다. 연습 기록도 보관하지만 완료시간 요약에서는 기본적으로 제외한다.','Retain practice records but exclude them from the default measured-trial summary.'),
('시간 초과 판정','timeout','제한시간에 도달하면 성공 클릭이 없어도 시행을 끝낸다. 이 시간을 성공한 시행의 완료시간처럼 평균에 넣지 않는다.','End an attempt at the time limit and report it as a timeout rather than a successful completion.'),
('포인터 이동량 집계','pointer_path','일정 간격으로 포인터 좌표를 기록하여 화면 안의 이동 경로를 추정한다. 이 값은 시선 이동 거리와 다른 지표다.','Sample pointer coordinates as a cursor-path estimate and never relabel the measure as eye movement.'),
('목표 클릭 판정','hit_test','완료는 왼쪽 버튼으로 목표 영역을 클릭했을 때만 인정한다. 본문이나 다른 요소를 누르면 오클릭을 기록하고 탐색을 계속한다.','Accept only a left click inside the target bounds; other content clicks are recorded without ending the task.'),
('표본 시각 동기화','clock_alignment','수행시간은 브라우저의 단조 증가 시계로 계산한다. 센서 수신 시각과 장치 시각은 별도 필드에 보관한다.','Use one monotonic browser clock for durations and retain server receive times as separate metadata.'),
('연속 배율 매핑','continuous_gain','낮은 높이 구간부터 최대 높이까지 배율을 연속적으로 바꾼다. 이진 모드의 진입 임계값을 연속 모드 앞에 붙이지 않는다.','Map relative distance continuously without placing the binary activation threshold in front of the mapping.'),
('이진 모드 히스테리시스','binary_hysteresis','진입 임계값보다 낮은 해제 임계값을 사용한다. 경계에서 잡음 때문에 모드가 빠르게 왕복하는 현상을 줄인다.','Use a lower release threshold than activation threshold to reduce rapid mode oscillation near the boundary.'),
('유효 신호 제한시간','stale_signal','마지막 수신 이후 경과시간을 확인한다. 일정 시간 새 표본이 없으면 배율을 기본값으로 돌리고 실센서 시행을 중단한다.','Return to unit gain and interrupt physical-sensor trials when no fresh sample arrives before the deadline.'),
('스크롤바 트랙 클릭','track_click','트랙의 빈 영역을 누르면 그 방향으로 화면 대부분을 이동한다. 목표 좌표를 스크롤바에 표시하거나 클릭 위치로 순간 이동시키지 않는다.','A track click moves approximately one viewport in the selected direction without exposing the target location.'),
('결과 요약 단위','summary_unit','먼저 참가자별로 조건별 요약을 만든다. 한 참가자의 많은 시행을 독립된 여러 참가자처럼 취급하지 않는다.','Aggregate within participants before group summaries rather than treating repeated trials as independent people.'),
('화면 크기 고정','viewport_lock','과제를 준비할 때 문서 영역의 실제 높이를 기록한다. 중간에 크기가 바뀌면 거리와 목표 배치가 달라지므로 다시 시작한다.','Record the document viewport and restart an attempt when resizing changes its geometry.'),
('키보드 탐색 제한','key_restrictions','Home과 End, 페이지 이동 키는 비교에서 제외한다. 브라우저 검색 단축키도 안내하고 감지 가능한 위반은 기록한다.','Exclude navigation shortcuts and document detected violations without claiming complete browser lockdown.'),
('장치 연결 전 점검','device_check','포트 선택과 수신 빈도, 영점, 들어 올림 반응을 순서대로 확인한다. 통신 성공만으로 센서의 거리 정확도가 입증되지는 않는다.','Check transport, sample rate, resting calibration and lift response before enabling physical-sensor trials.'),
('자체 설문 문항','questionnaire','통제감과 손의 편안함, 피로도를 각각 묻는다. 직접 만든 문항을 검증된 표준 척도 이름으로 보고하지 않는다.','Ask separate questions about control, comfort and fatigue and identify them as custom items.'),
('발표 시뮬레이션 구분','simulation_label','모의 높이 입력을 사용한 세션에는 시뮬레이션 표시를 유지한다. 해당 기록을 실제 센서로 수행한 결과처럼 해석하지 않는다.','Mark simulated lift input throughout the session and keep its records separate from physical-sensor results.'),
('내보내기 재현성','export_manifest','설정과 문서 변형, 과제 순서, 원본 이벤트를 함께 내보낸다. 숫자 요약만으로는 이동 과정과 입력 오류를 다시 확인하기 어렵다.','Export configuration, document variants, trial order and raw events together with summary measures.')
]

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    pdfmetrics.registerFont(TTFont('LabSans',str(ROOT/'tools'/'DejaVuSans.ttf')))
    catalog={'version':'original-content-1','variants':{}}
    for vi,variant in enumerate('ABC'):
        topics=list(TOPICS);random.Random(711+vi).shuffle(topics)
        units=[]
        for i,(title,slug,body,english) in enumerate(topics):
            values=[3+vi,10+vi*5,120+vi*30]
            code=f'''# {'─'*60}\n# {i+1:02d}. {title}\n# {body}\n\nclass {''.join(x.title() for x in slug.split('_'))}Policy:\n    \"\"\"{english}\"\"\"\n\n    def __init__(self, limit={values[0]}, timeout_ms={values[2]}):\n        self.limit = limit\n        self.timeout_ms = timeout_ms\n        self.records = {{}}\n        self.enabled = True\n\n    def validate(self, item, now_ms):\n        if item is None or not self.enabled:\n            return {{'accepted': False, 'reason': 'unavailable'}}\n        key = item.get('id', '')\n        if not key:\n            return {{'accepted': False, 'reason': 'missing_id'}}\n        previous = self.records.get(key)\n        if previous and now_ms - previous['at'] > self.timeout_ms:\n            self.records.pop(key, None)\n        return {{'accepted': True, 'key': key}}\n\n    def commit(self, item, now_ms):\n        result = self.validate(item, now_ms)\n        if result['accepted']:\n            self.records[result['key']] = {{'at': now_ms, 'value': item}}\n        return result\n'''
            # Different implementation bodies keep the long file varied.
            if i%3==1:
                code += f'''\n    def export_recent(self, now_ms):\n        return [record for record in self.records.values()\n                if now_ms - record['at'] <= self.timeout_ms]\n\n    def reset(self):\n        self.records.clear()\n        self.enabled = True\n'''
            elif i%3==2:
                code += '''\n    def summarize(self):\n        counts = {'accepted': 0, 'rejected': 0}\n        for record in self.records.values():\n            field = 'accepted' if record['value'].get('valid', True) else 'rejected'\n            counts[field] += 1\n        return counts\n'''
            units.append(dict(id=f'u{i:02d}',title=title,slug=slug,body=body,english=english,code=code,
                              detail=f'검토 항목 {i+1}: {title}에 관한 입력, 판단 기준, 실패 시 동작을 따로 남긴다. 설정 버전 {variant}에서는 시행 도중 이 기준을 변경하지 않는다.',
                              question=f'{title}은 구체적으로 어떻게 처리하면 될까? 특히 비교 실험에서 무엇을 기록해야 하는지 설명해줘.'))
        catalog['variants'][variant]=units
        make_pdf(variant,units[:30])
    (OUT/'documents.json').write_text(json.dumps(catalog,ensure_ascii=False),encoding='utf-8')

def make_pdf(variant,units):
    c=canvas.Canvas(str(OUT/f'field_manual_{variant}.pdf'),pagesize=(595,842),pageCompression=1)
    c.setTitle(f'Interaction Systems Field Manual - Variant {variant} (Original experimental content)')
    for i,u in enumerate(units):
        c.setFillColor(HexColor('#187b72'));c.rect(48,772,32,4,fill=1,stroke=0)
        c.setFont('LabSans',9);c.drawString(48,792,'MOUSELIFT LAB  /  ORIGINAL EXPERIMENT DOCUMENT')
        c.setFillColor(HexColor('#192d36'));c.setFont('LabSans',21)
        c.drawString(48,736,f'{i+1:02d}  '+u['slug'].replace('_',' ').title())
        c.setFont('LabSans',10);c.setFillColor(HexColor('#53636e'))
        y=700
        paragraphs=[u['english'],
          f'This chapter defines the {u["slug"].replace("_"," ")} policy for a local document navigation experiment. The implementation separates input collection, state changes and durable output so that a failure can be traced to its source.',
          'The operator records the configuration before starting a block. Parameters remain unchanged during a measured attempt. If the viewport, device or input source changes, the attempt ends with an explicit interruption record.',
          f'For variant {variant}, the audit checklist includes the initial state, the triggering observation and the resulting update. Each record keeps an anonymous session code and a monotonic elapsed time. Raw observations remain available for review.']
        for para in paragraphs:
            for line in textwrap.wrap(para,88):c.drawString(48,y,line);y-=15
            y-=15
        c.setFillColor(HexColor('#e9eef0'));c.roundRect(48,340,499,72,4,fill=1,stroke=0)
        c.setFillColor(HexColor('#314752'));c.setFont('LabSans',10)
        c.drawString(62,388,'IMPLEMENTATION NOTE')
        for j,line in enumerate(textwrap.wrap(u['english'],77)):c.drawString(62,369-j*14,line)
        c.setFont('LabSans',12);c.drawString(48,298,'Verification checklist')
        c.setFont('LabSans',10)
        checklist=['Confirm input units and valid ranges.','Verify state transitions at both boundaries.','Preserve errors and pending observations.','Review a complete attempt before the next block.','Export configuration together with raw records.']
        for j,item in enumerate(checklist):c.drawString(58,268-j*26,f'{j+1}.  {item}')
        c.setStrokeColor(HexColor('#d8e1e5'));c.line(48,67,547,67)
        c.setFont('LabSans',8);c.drawString(48,49,f'Field Manual {variant} · synthetic original material · not a published paper')
        c.drawRightString(547,49,f'{i+1} / {len(units)}');c.showPage()
    c.save()

if __name__=='__main__':main()
