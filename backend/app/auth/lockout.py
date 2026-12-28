"""로그인 시도 제한(#168): 같은 이메일로 연속 실패가 쌓이면 잠시 로그인을 막는다.

키는 users 행이 아니라 입력한 이메일 글자다. 없는 이메일도 똑같이 세고 잠가서, 잠김 여부로 가입 여부를 알 수 없다.
shortcut: 서버 메모리에 둔다(재시작하면 초기화, 서버가 여러 대면 공유 안 됨). 서버를 늘리거나 재시작 초기화가 문제면 DB 표로 옮긴다(#43 배포 때 재검토).
"""

import threading  # 요청이 동시에 와도 횟수가 꼬이지 않게 하는 잠금
from datetime import UTC, datetime, timedelta  # 현재 시각, 시간 계산
from math import ceil  # 남은 시간을 올림으로 알려 준다

from app.errors import AppError  # 공통 오류

MAX_FAILURES = 5  # 연속 실패 허용 횟수 (임시 확정, 인터뷰 후 재검토). 5번째 실패에서 잠근다
LOCK_MINUTES = 15  # 잠금 시간 (임시 확정). 마지막 실패 후 이만큼 지나면 횟수도 자동으로 잊는다
MAX_KEYS = 10000  # 메모리 보호: 이 개수를 넘으면 지난 기록부터 지운다
LOCKED_MESSAGE = "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요."  # 이메일이 있든 없든 같은 문장

_records: dict[str, tuple[int, datetime, datetime | None]] = {}  # 이메일 → (연속 실패 수, 마지막 실패 시각, 잠금 해제 시각)
_lock = threading.Lock()  # 딕셔너리를 한 번에 한 요청만 만지게 한다


def now() -> datetime:
    return datetime.now(UTC)  # 테스트가 이 함수를 바꿔 시간을 고정한다


def reset() -> None:
    with _lock:
        _records.clear()  # 모든 기록 삭제 (테스트용)
        _reset_requests.clear()  # 재설정 요청 기록도 삭제
        _verify_mails.clear()  # 가입 인증 메일 기록도 삭제


def check_not_locked(email: str, at: datetime) -> None:
    """잠금 중이면 429. 비밀번호가 맞아도 막는다."""
    with _lock:
        record = _records.get(email)  # 이 이메일의 기록 (없으면 None)
    if record and record[2] and record[2] > at:  # 잠금 해제 시각이 아직 안 지났으면
        raise AppError(429, "TOO_MANY_ATTEMPTS", LOCKED_MESSAGE)


def record_failure(email: str, at: datetime) -> None:
    """실패 1회 기록. 5번째면 15분 잠근다. 예) 12:00 실패 5번 → 12:15까지 잠금."""
    with _lock:
        count, last, _ = _records.get(email, (0, at, None))  # 이전 기록 (없으면 0회)
        if at - last >= timedelta(minutes=LOCK_MINUTES):  # 마지막 실패 후 15분이 지났으면 새로 센다
            count = 0
        count += 1  # 이번 실패
        locked_until = at + timedelta(minutes=LOCK_MINUTES) if count >= MAX_FAILURES else None  # 5번째면 잠금 시각
        _records[email] = (count, at, locked_until)
        if len(_records) > MAX_KEYS:  # 없는 이메일을 마구 보내 메모리를 채우는 공격 방어
            for key in sorted(_records, key=lambda k: _records[k][1])[: MAX_KEYS // 2]:  # 마지막 실패가 오래된 절반
                del _records[key]


def record_success(email: str) -> None:
    with _lock:
        _records.pop(email, None)  # 성공하면 연속 실패 횟수를 0으로 되돌린다


RESET_MAX_REQUESTS = 3  # 재설정 메일 요청 허용 횟수 (임시 확정, #170)
_reset_requests: dict[str, list[datetime]] = {}  # 이메일 → 최근 요청 시각들 (로그인 실패 기록과 따로 센다)


VERIFY_MAX_MAILS = 5  # 이메일을 확인하지 않은 가입 계정에 보내는 인증 메일 수 (임시값, #171)
VERIFY_MINUTES = 60  # 위 횟수를 세는 시간
_verify_mails: dict[str, list[datetime]] = {}  # 이메일 → 최근 인증 메일 시각들


def _allow(store: dict[str, list[datetime]], email: str, at: datetime, limit: int, minutes: int) -> None:
    """최근 minutes 분 안에 limit 번까지만 통과시키고 기록한다. 넘으면 429."""
    with _lock:
        recent = [t for t in store.get(email, []) if at - t < timedelta(minutes=minutes)]  # 시간 안의 기록만
        if len(recent) >= limit:  # 이미 한도만큼 했으면
            raise AppError(429, "TOO_MANY_ATTEMPTS", LOCKED_MESSAGE)
        store[email] = [*recent, at]  # 이번 요청을 기록한다
        if len(store) > MAX_KEYS:  # 메모리 보호: 가장 최근 요청이 오래된 절반을 지운다
            for key in sorted(store, key=lambda k: store[k][-1])[: MAX_KEYS // 2]:
                del store[key]


def allow_reset_request(email: str, at: datetime) -> None:
    """같은 이메일로 15분에 3번까지만 재설정 메일을 요청할 수 있다. 없는 이메일도 똑같이 센다(존재 여부 노출 금지)."""
    _allow(_reset_requests, email, at, RESET_MAX_REQUESTS, LOCK_MINUTES)


def verify_mail_wait(email: str, at: datetime) -> int:
    """확인 안 된 주소로 다음 인증 메일을 보낼 수 있을 때까지 남은 초. 한도 전이면 0. 예) 12:00 부터 5통 보냈고 지금 12:05 면 3300."""
    with _lock:
        recent = [t for t in _verify_mails.get(email, []) if at - t < timedelta(minutes=VERIFY_MINUTES)]  # 1시간 안의 기록만
    if len(recent) < VERIFY_MAX_MAILS:  # 아직 더 보낼 수 있다
        return 0
    return ceil((recent[0] + timedelta(minutes=VERIFY_MINUTES) - at).total_seconds())  # 가장 오래된 메일이 1시간을 채우면 한 통이 풀린다


def allow_verify_mail(email: str, at: datetime) -> None:
    """남의 주소로 가입해 인증 메일을 계속 보내는 것을 막는다. 예) 60초마다 다시 로그인해도 하루 1,440통이 아니라 최대 120통."""
    if wait := verify_mail_wait(email, at):  # 로그인 잠금과 다른 코드: 화면이 코드 입력칸을 닫지 않아 마지막에 받은 코드를 쓸 수 있다
        raise AppError(429, "OTP_MAIL_LIMIT",
                       f"인증코드 메일은 1시간에 {VERIFY_MAX_MAILS}통까지 보냅니다. 약 {ceil(wait / 60)}분 뒤에 다시 받을 수 있습니다.",
                       {"retry_after": wait})
    _allow(_verify_mails, email, at, VERIFY_MAX_MAILS, VERIFY_MINUTES)  # 이번 메일을 기록한다
