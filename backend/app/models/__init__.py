"""Exporta todos los modelos para que Alembic los descubra via metadata."""
from app.db.base import Base
from app.models.workspace import WorkspaceEntry
from app.models.ai_output import AiOutput
from app.models.assistant_message import AssistantMessage
from app.models.assistant_operation import AssistantOperation
from app.models.book import Book, BookMessage, BookSection
from app.models.bug_report import BugReport
from app.models.chat import ChatConversation, ChatMember, ChatMessage
from app.models.classwork import (
    ClassAssignment,
    ClassAssignmentAttachment,
    ClassAssignmentCompletion,
    ClassTopic,
    ClassWorkComment,
    ClassWorkFile,
)
from app.models.course import Course
from app.models.document import Document
from app.models.enums import (
    IntegrationStatus,
    Provider,
    SourcePlatform,
    SyncStatus,
    TaskPriority,
    TaskStatus,
)
from app.models.flashcard import Flashcard
from app.models.focus_session import FocusSession
from app.models.grade import Grade
from app.models.important_date import ImportantDate
from app.models.integration import Integration
from app.models.notebook import Notebook, NotebookAction, NotebookMessage, NotebookSource
from app.models.quiz import Quiz
from app.models.schedule_block import ScheduleBlock
from app.models.shared_class import (
    ClassEvent,
    ClassMembership,
    ClassMessage,
    SharedClass,
)
from app.models.storage_cleanup import StorageCleanup
from app.models.sync_log import SyncLog
from app.models.task import Task
from app.models.timetable_entry import TimetableEntry
from app.models.upload_session import UploadSession
from app.models.user import User

__all__ = [
    "AiOutput",
    "AssistantMessage",
    "AssistantOperation",
    "Base",
    "Book",
    "BookMessage",
    "BookSection",
    "BugReport",
    "ChatConversation",
    "ChatMember",
    "ChatMessage",
    "ClassTopic",
    "ClassWorkFile",
    "ClassAssignmentAttachment",
    "ClassWorkComment",
    "ClassAssignment",
    "ClassAssignmentCompletion",
    "ClassEvent",
    "ClassMembership",
    "ClassMessage",
    "Course",
    "Document",
    "Flashcard",
    "FocusSession",
    "Grade",
    "ImportantDate",
    "Integration",
    "Notebook",
    "NotebookSource",
    "Quiz",
    "ScheduleBlock",
    "SharedClass",
    "StorageCleanup",
    "SyncLog",
    "Task",
    "TimetableEntry",
    "UploadSession",
    "User",
    "IntegrationStatus",
    "Provider",
    "SourcePlatform",
    "SyncStatus",
    "TaskPriority",
    "TaskStatus",
]

from app.models.office import OfficeDocument, OfficeDocumentVersion
from app.models.admin import (
    AdminAnnouncement,
    AdminAuditLog,
    AdminSurvey,
    AdminSurveyProposal,
    AdminSurveyProposalVote,
    AdminSurveyResponse,
    AnnouncementReceipt,
    FeatureFlag,
    SheetSyncJob,
    UserActivityEvent,
    UserGroup,
    UserGroupMember,
)

__all__.extend(
    [
        "AdminAnnouncement",
        "AdminAuditLog",
        "AdminSurvey",
        "AdminSurveyProposal",
        "AdminSurveyProposalVote",
        "AdminSurveyResponse",
        "AnnouncementReceipt",
        "FeatureFlag",
        "OfficeDocument",
        "OfficeDocumentVersion",
        "SheetSyncJob",
        "UserActivityEvent",
        "UserGroup",
        "UserGroupMember",
    ]
)
__all__.append("WorkspaceEntry")
