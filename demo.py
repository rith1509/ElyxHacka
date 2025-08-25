import os
import json
from datetime import datetime, timedelta
from typing import List, Optional, Dict
from collections import defaultdict

from pydantic import BaseModel
from dotenv import load_dotenv

# LangChain updated imports
from langchain_openai import ChatOpenAI
from langchain.prompts import ChatPromptTemplate
from langchain.output_parsers import PydanticOutputParser

# -------------------
# 1. Load environment variables
# -------------------
load_dotenv()

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
if not OPENAI_API_KEY:
    raise ValueError("OPENAI_API_KEY not found in .env file")

# -------------------
# 2. Define schemas
# -------------------
class ChatMessage(BaseModel):
    chat_id: str
    event_id: int
    timestamp: str
    sender: str
    message: str

class ChatMessagesList(BaseModel):
    chats: List[ChatMessage]

class Episode(BaseModel):
    event_id: int
    date: str
    type: str
    title: str
    trigger: str
    decision: str
    reason: str
    data: Optional[Dict] = None
    internal_metrics: Optional[Dict] = None
    source_chat_ids: Optional[List[str]] = None

# -------------------
# 3. Generate episode skeleton
# -------------------
def generate_episode_skeleton(start_date: str, months: int = 8) -> List[Episode]:
    start_dt = datetime.fromisoformat(start_date)
    episodes = []
    eid = 1000

    for week in range(months * 4):  # 4 weeks per month
        week_date = start_dt + timedelta(weeks=week)

        # Example: 1 diagnostic every 12 weeks
        if week % 12 == 0:
            episodes.append(Episode(
                event_id=eid,
                date=week_date.strftime("%Y-%m-%d"),
                type="diagnostic",
                title="Full Diagnostics",
                trigger="Scheduled quarterly check-up",
                decision="Run complete blood panel and wearable sync",
                reason="Quarterly progress tracking",
                data={"tests": {"LDL": 150, "A1c": 5.6}}
            ))
            eid += 1

        # Example: fitness update every 2 weeks
        if week % 2 == 0:
            episodes.append(Episode(
                event_id=eid,
                date=week_date.strftime("%Y-%m-%d"),
                type="plan_update_fitness",
                title="Update training plan",
                trigger="Data review shows improvement",
                decision="Increase workout intensity",
                reason="Progressive overload",
                data={"wearables": {"hrv_ms": 65, "resting_hr_bpm": 55}}
            ))
            eid += 1

        # Example: member query (simulate ~3/week for brevity)
        for i in range(3):
            episodes.append(Episode(
                event_id=eid,
                date=(week_date + timedelta(days=i)).strftime("%Y-%m-%d"),
                type="member_query",
                title="Member health query",
                trigger="Member asked a specific question",
                decision="Responded with guidance",
                reason="Support adherence",
            ))
            eid += 1

    return episodes

# -------------------
# 4. Group by week number
# -------------------
def group_by_week(episodes: List[Episode]):
    episodes_sorted = sorted(episodes, key=lambda e: e.date)
    grouped = defaultdict(list)
    for e in episodes_sorted:
        week_num = datetime.fromisoformat(e.date).isocalendar()[1]
        grouped[week_num].append(e)
    return grouped

# -------------------
# 5. Setup LLM & parser
# -------------------
parser = PydanticOutputParser(pydantic_object=ChatMessagesList)

prompt = ChatPromptTemplate.from_template("""
You are simulating realistic WhatsApp chats between Rohan Patel (member) 
and the Elyx Life team (Ruby – concierge, Dr. Warren – medical strategist, etc.).

Persona:
- 46-year-old high-stress executive
- High blood pressure, improving fitness
- Communicates over WhatsApp with multiple team members

Here are the structured episodes for this week:
{episodes}

Instructions:
- For each episode, produce a natural WhatsApp conversation linked to the event_id.
- Each message must include: chat_id, event_id, timestamp, sender, message.
- chat_id should be unique (use 'week-XX-msg-N' format).
- Timestamps should align with the episode date.
- Tone: realistic, role-consistent.
- Output only valid JSON matching this schema: {format_instructions}
""")

llm = ChatOpenAI(
    model="gpt-4o",
    temperature=0.7,
    api_key=OPENAI_API_KEY
)

# -------------------
# 6. Main generation loop
# -------------------
def main():
    episodes = generate_episode_skeleton("2025-01-06")
    weekly_batches = group_by_week(episodes)

    all_chats = []

    for week_num, eps in weekly_batches.items():
        episodes_json = json.dumps([e.model_dump() for e in eps], indent=2)
        _prompt = prompt.format(
            episodes=episodes_json,
            format_instructions=parser.get_format_instructions()
        )

        response = llm.invoke(_prompt)
        chats_obj = parser.parse(response.content)
        all_chats.extend([c.model_dump() for c in chats_obj.chats])

    # Link chats to episodes
    chats_by_event = defaultdict(list)
    for chat in all_chats:
        chats_by_event[chat["event_id"]].append(chat["chat_id"])

    for e in episodes:
        e.source_chat_ids = chats_by_event.get(e.event_id, [])

    # Save to JSON
    with open("events.json", "w") as f:
        json.dump([e.model_dump() for e in episodes], f, indent=2)

    with open("chats.json", "w") as f:
        json.dump(all_chats, f, indent=2)

    print("Generated events.json and chats.json")

if __name__ == "__main__":
    main()
